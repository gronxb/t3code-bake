// PdfPages on Windows: WinRT Windows.Data.Pdf local-copy rasterization into private per-handle
// cache PNGs with bounded resources, serialized rendering, and deterministic cleanup.
// Spec: PdfPages.native.ts next to this file.
use crate::pdf_pages_spec::*;
use bake_runtime::app_directories::AppDirectories;
use bake_runtime::file_address::{file_address, file_path, is_file_address};
use bake_runtime::modules::ModuleError;
use std::collections::{HashMap, VecDeque};
use std::ffi::c_void;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use windows::{
    Data::Pdf::{PdfDocument, PdfPageRenderOptions},
    Graphics::Imaging::BitmapEncoder,
    Storage::Streams::{DataReader, DataWriter, InMemoryRandomAccessStream},
    UI::Color,
    Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize},
    core::{Error as WinError, HRESULT, HSTRING, Result as WinResult},
};

const MAX_URI_LEN: usize = 8_192;
const MAX_PDF_FILE_BYTES: u64 = 128 * 1024 * 1024;
const MAX_RENDERED_PNG_BYTES: u64 = 64 * 1024 * 1024;
const MAX_RENDER_EDGE: u32 = 2048;
const MAX_OPEN_DOCUMENTS: usize = 16;
const MAX_RENDERED_FILES_PER_DOC: usize = 64;
const STREAM_CHUNK_BYTES: usize = 1024 * 1024;
const CACHE_SUBDIR: &str = "pdf-pages";
const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// Win32 ERROR_WRONG_PASSWORD (1323) as HRESULT (`0x8007052B`).
const HRESULT_ERROR_WRONG_PASSWORD: i32 = 0x8007_052B_u32 as i32;
/// Win32 ERROR_INVALID_PASSWORD (86) as HRESULT (`0x80070056`).
const HRESULT_ERROR_INVALID_PASSWORD: i32 = 0x8007_0056_u32 as i32;

static NEXT_DOCUMENT_ID: AtomicI64 = AtomicI64::new(1);
static NEXT_CACHE_NONCE: AtomicU64 = AtomicU64::new(1);

#[link(name = "ole32")]
unsafe extern "system" {
    fn CoIncrementMTAUsage(cookie: *mut *mut c_void) -> i32;
}

/// Keeps the process-wide WinRT MTA alive across worker threads so `windows-core`'s process-static
/// activation factory cache is never invalidated by MTA teardown between calls.
fn ensure_winrt_mta() {
    static MTA_USAGE: OnceLock<usize> = OnceLock::new();
    let _ = MTA_USAGE.get_or_init(|| {
        let mut cookie: *mut c_void = std::ptr::null_mut();
        let hr = unsafe { CoIncrementMTAUsage(&mut cookie) };
        if hr < 0 {
            let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
        }
        cookie as usize
    });
}

// --- Pure path, geometry, PNG header, and HRESULT helpers ---

#[derive(Clone, Debug, PartialEq, Eq)]
struct AppRoots {
    documents: PathBuf,
    cache: PathBuf,
    temporary: PathBuf,
}

impl AppRoots {
    fn from_app_directories(dirs: &AppDirectories) -> Self {
        Self {
            documents: dirs.documents.clone(),
            cache: dirs.cache.clone(),
            temporary: dirs.temporary.clone(),
        }
    }

    fn allowed_roots(&self) -> [&Path; 3] {
        [
            self.documents.as_path(),
            self.cache.as_path(),
            self.temporary.as_path(),
        ]
    }
}

fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(rest) = raw.strip_prefix(r"\\?\") {
        if rest.as_bytes().get(1) == Some(&b':') {
            return PathBuf::from(rest);
        }
    }
    path.to_path_buf()
}

fn normalize_lexical(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other),
        }
    }
    out
}

fn path_within_root(canonical_child: &Path, root: &Path) -> bool {
    let Ok(canonical_root) = fs::canonicalize(root) else {
        return false;
    };
    canonical_child != canonical_root && canonical_child.starts_with(&canonical_root)
}

fn validate_local_pdf_uri(raw: &str, roots: &AppRoots) -> Result<PathBuf, ModuleError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(ModuleError::new("E_ARGUMENT", "PDF URI is empty."));
    }
    if trimmed.len() > MAX_URI_LEN {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            "PDF URI exceeds maximum length.",
        ));
    }
    if !is_file_address(trimmed) {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            "PDF URI must be a local file:// address.",
        ));
    }
    if trimmed.ends_with('/') || trimmed.ends_with('\\') {
        return Err(ModuleError::new("E_ARGUMENT", "PDF URI must name a file."));
    }
    let decoded = file_path(trimmed)
        .map_err(|why| ModuleError::new("E_ARGUMENT", format!("Invalid PDF file URI: {why}")))?;
    let candidate = normalize_lexical(Path::new(&*decoded));
    let canonical = fs::canonicalize(&candidate)
        .map_err(|_| ModuleError::new("E_NOT_FOUND", "PDF file is not accessible."))?;
    let meta = fs::metadata(&canonical)
        .map_err(|_| ModuleError::new("E_NOT_FOUND", "PDF file cannot be inspected."))?;
    if !meta.is_file() {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            "PDF URI must name a regular file.",
        ));
    }
    if !roots
        .allowed_roots()
        .iter()
        .any(|root| path_within_root(&canonical, root))
    {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            "PDF file URI must stay inside the app directories.",
        ));
    }
    Ok(canonical)
}

fn read_bounded_pdf_bytes(path: &Path, max_bytes: u64) -> Result<Vec<u8>, ModuleError> {
    let file = File::open(path)
        .map_err(|_| ModuleError::new("E_NOT_FOUND", "PDF file could not be opened."))?;
    if let Ok(meta) = file.metadata() {
        if meta.len() == 0 {
            return Err(ModuleError::new("E_INVALID_PDF", "PDF file is empty."));
        }
        if meta.len() > max_bytes {
            return Err(ModuleError::new(
                "E_TOO_LARGE",
                "PDF file exceeds maximum supported size.",
            ));
        }
    }
    let mut bytes = Vec::new();
    file.take(max_bytes.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|_| ModuleError::new("E_IO", "Could not read PDF file."))?;
    if bytes.is_empty() {
        return Err(ModuleError::new("E_INVALID_PDF", "PDF file is empty."));
    }
    if (bytes.len() as u64) > max_bytes {
        return Err(ModuleError::new(
            "E_TOO_LARGE",
            "PDF file exceeds maximum supported size.",
        ));
    }
    Ok(bytes)
}

fn clamp_render_max_edge(requested: i64) -> Result<u32, ModuleError> {
    if requested <= 0 {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            "maxEdge must be a positive integer.",
        ));
    }
    Ok(requested.min(i64::from(MAX_RENDER_EDGE)) as u32)
}

fn compute_render_size(
    page_width: f64,
    page_height: f64,
    max_edge: u32,
) -> Result<(u32, u32), ModuleError> {
    if !page_width.is_finite()
        || !page_height.is_finite()
        || page_width <= 0.0
        || page_height <= 0.0
    {
        return Err(ModuleError::new(
            "E_INVALID_PDF",
            "PDF page has invalid dimensions.",
        ));
    }
    let target_max = max_edge.clamp(1, MAX_RENDER_EDGE);
    let longest = page_width.max(page_height);
    let scale = f64::from(target_max) / longest;
    let width = (page_width * scale)
        .round()
        .clamp(1.0, f64::from(target_max)) as u32;
    let height = (page_height * scale)
        .round()
        .clamp(1.0, f64::from(target_max)) as u32;
    Ok((width, height))
}

fn parse_png_dimensions(png_bytes: &[u8]) -> Result<(u32, u32), ModuleError> {
    if png_bytes.len() < 24 || png_bytes[..8] != PNG_SIGNATURE || &png_bytes[12..16] != b"IHDR" {
        return Err(ModuleError::new(
            "E_RENDER",
            "Rendered output is not a valid PNG image.",
        ));
    }
    let width = u32::from_be_bytes([png_bytes[16], png_bytes[17], png_bytes[18], png_bytes[19]]);
    let height = u32::from_be_bytes([png_bytes[20], png_bytes[21], png_bytes[22], png_bytes[23]]);
    if width == 0 || height == 0 || width > MAX_RENDER_EDGE || height > MAX_RENDER_EDGE {
        return Err(ModuleError::new(
            "E_RENDER",
            "Rendered PNG dimensions are out of bounds.",
        ));
    }
    Ok((width, height))
}

fn is_password_hresult(code: HRESULT) -> bool {
    code.0 == HRESULT_ERROR_WRONG_PASSWORD || code.0 == HRESULT_ERROR_INVALID_PASSWORD
}

fn create_handle_cache_dir(cache_root: &Path, document_id: i64) -> Result<PathBuf, ModuleError> {
    fs::create_dir_all(cache_root)
        .map_err(|_| ModuleError::new("E_IO", "Could not prepare app cache directory."))?;
    let base = cache_root.join(CACHE_SUBDIR);
    fs::create_dir_all(&base)
        .map_err(|_| ModuleError::new("E_IO", "Could not prepare PDF cache directory."))?;
    let nonce = NEXT_CACHE_NONCE.fetch_add(1, Ordering::Relaxed);
    let dir = base.join(format!("doc-{}-{nonce}-{document_id}", std::process::id()));
    fs::create_dir(&dir)
        .map_err(|_| ModuleError::new("E_IO", "Could not create per-document cache directory."))?;
    let canonical = fs::canonicalize(&dir).map_err(|_| {
        let _ = fs::remove_dir_all(&dir);
        ModuleError::new("E_IO", "Could not verify per-document cache directory.")
    })?;
    if !path_within_root(&canonical, cache_root) {
        let _ = fs::remove_dir_all(&dir);
        return Err(ModuleError::new(
            "E_IO",
            "Per-document cache directory escaped app cache root.",
        ));
    }
    Ok(canonical)
}

fn write_exclusive_png(
    handle_cache_dir: &Path,
    page_index: u32,
    seq: u64,
    bytes: &[u8],
) -> Result<(PathBuf, String), ModuleError> {
    let path = handle_cache_dir.join(format!("page-{page_index}-{seq}.png"));
    let write_res = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .and_then(|mut file| {
            file.write_all(bytes)?;
            file.flush()
        });
    if write_res.is_err() {
        let _ = fs::remove_file(&path);
        return Err(ModuleError::new(
            "E_IO",
            "Could not write rendered PDF page.",
        ));
    }
    let clean_path = strip_verbatim_prefix(&path);
    let uri = file_address(&clean_path).map_err(|_| {
        let _ = fs::remove_file(&path);
        ModuleError::new("E_IO", "Could not encode rendered PDF page URI.")
    })?;
    Ok((path, uri))
}

// --- Backend abstraction (real WinRT Windows.Data.Pdf + injectable for unit tests) ---

enum OpenOutcome {
    Opened {
        page_count: u32,
        document: Box<dyn PdfDocumentBackend>,
    },
    PasswordRequired,
}

struct RenderedPng {
    bytes: Vec<u8>,
    width: u32,
    height: u32,
}

trait PdfBackend: Send + Sync + 'static {
    fn open(&self, bytes: Vec<u8>, password: &str) -> Result<OpenOutcome, ModuleError>;
}

trait PdfDocumentBackend: Send + 'static {
    fn render_page(&mut self, page_index: u32, max_edge: u32) -> Result<RenderedPng, ModuleError>;
}

struct WinRtPdfBackend;

struct WinRtPdfDocument {
    doc: PdfDocument,
    // Keep the backing in-memory stream alive for the document's lifetime.
    _stream: InMemoryRandomAccessStream,
}

impl WinRtPdfBackend {
    fn stream_from_bytes(bytes: &[u8]) -> WinResult<InMemoryRandomAccessStream> {
        let stream = InMemoryRandomAccessStream::new()?;
        let writer = DataWriter::CreateDataWriter(&stream)?;
        for chunk in bytes.chunks(STREAM_CHUNK_BYTES) {
            writer.WriteBytes(chunk)?;
            let _ = writer.StoreAsync()?.join()?;
        }
        let _ = writer.FlushAsync()?.join()?;
        let _ = writer.DetachStream()?;
        stream.Seek(0)?;
        Ok(stream)
    }

    fn read_all_stream(stream: &InMemoryRandomAccessStream) -> Result<Vec<u8>, ModuleError> {
        let size = stream
            .Size()
            .map_err(|_| ModuleError::new("E_RENDER", "Could not query rendered PNG size."))?;
        if size == 0 || size > MAX_RENDERED_PNG_BYTES {
            return Err(ModuleError::new(
                "E_RENDER",
                "Rendered PNG size is out of bounds.",
            ));
        }
        let total = usize::try_from(size)
            .map_err(|_| ModuleError::new("E_RENDER", "Rendered PNG size overflow."))?;
        stream
            .Seek(0)
            .map_err(|_| ModuleError::new("E_RENDER", "Could not rewind rendered PNG stream."))?;
        let reader = DataReader::CreateDataReader(stream)
            .map_err(|_| ModuleError::new("E_RENDER", "Could not open rendered PNG reader."))?;
        let mut out = Vec::with_capacity(total);
        let mut remaining = total;
        while remaining > 0 {
            let ask = remaining.min(STREAM_CHUNK_BYTES) as u32;
            let loaded = reader
                .LoadAsync(ask)
                .and_then(|op| op.join())
                .map_err(|_| ModuleError::new("E_RENDER", "Could not read rendered PNG bytes."))?
                as usize;
            if loaded == 0 {
                break;
            }
            let start = out.len();
            out.resize(start + loaded, 0);
            reader
                .ReadBytes(&mut out[start..])
                .map_err(|_| ModuleError::new("E_RENDER", "Could not copy rendered PNG bytes."))?;
            remaining = remaining.saturating_sub(loaded);
        }
        let _ = reader.DetachStream();
        if out.len() != total {
            return Err(ModuleError::new(
                "E_RENDER",
                "Rendered PNG stream ended unexpectedly.",
            ));
        }
        Ok(out)
    }

    fn map_open_error(err: WinError) -> Result<OpenOutcome, ModuleError> {
        if is_password_hresult(err.code()) {
            return Ok(OpenOutcome::PasswordRequired);
        }
        Err(ModuleError::new(
            "E_INVALID_PDF",
            format!(
                "Could not open PDF document (0x{:08X}).",
                err.code().0 as u32
            ),
        ))
    }
}

impl PdfBackend for WinRtPdfBackend {
    fn open(&self, bytes: Vec<u8>, password: &str) -> Result<OpenOutcome, ModuleError> {
        ensure_winrt_mta();
        let stream = Self::stream_from_bytes(&bytes)
            .map_err(|_| ModuleError::new("E_IO", "Could not buffer PDF stream."))?;
        let open_result = if password.is_empty() {
            PdfDocument::LoadFromStreamAsync(&stream).and_then(|op| op.join())
        } else {
            let secret = HSTRING::from(password);
            PdfDocument::LoadFromStreamWithPasswordAsync(&stream, &secret).and_then(|op| op.join())
        };
        let doc = match open_result {
            Ok(doc) => doc,
            Err(err) => return Self::map_open_error(err),
        };
        let page_count = doc
            .PageCount()
            .map_err(|_| ModuleError::new("E_INVALID_PDF", "Could not read PDF page count."))?;
        if page_count == 0 {
            return Err(ModuleError::new(
                "E_INVALID_PDF",
                "PDF document has no pages.",
            ));
        }
        Ok(OpenOutcome::Opened {
            page_count,
            document: Box::new(WinRtPdfDocument {
                doc,
                _stream: stream,
            }),
        })
    }
}

impl PdfDocumentBackend for WinRtPdfDocument {
    fn render_page(&mut self, page_index: u32, max_edge: u32) -> Result<RenderedPng, ModuleError> {
        ensure_winrt_mta();
        let page = self
            .doc
            .GetPage(page_index)
            .map_err(|_| ModuleError::new("E_RENDER", "Could not access PDF page."))?;
        let render_result = (|| -> Result<RenderedPng, ModuleError> {
            // PdfPage::Size already incorporates MediaBox, CropBox, and Rotation.
            let size = page
                .Size()
                .map_err(|_| ModuleError::new("E_RENDER", "Could not read PDF page size."))?;
            let (target_w, target_h) =
                compute_render_size(f64::from(size.Width), f64::from(size.Height), max_edge)?;
            let options = PdfPageRenderOptions::new().map_err(|_| {
                ModuleError::new("E_RENDER", "Could not create PDF render options.")
            })?;
            options
                .SetDestinationWidth(target_w)
                .and_then(|_| options.SetDestinationHeight(target_h))
                .and_then(|_| {
                    options.SetBackgroundColor(Color {
                        A: 255,
                        R: 255,
                        G: 255,
                        B: 255,
                    })
                })
                .and_then(|_| options.SetIsIgnoringHighContrast(true))
                .and_then(|_| {
                    let png_id = BitmapEncoder::PngEncoderId()?;
                    options.SetBitmapEncoderId(png_id)
                })
                .map_err(|_| {
                    ModuleError::new("E_RENDER", "Could not configure PDF render options.")
                })?;

            let stream = InMemoryRandomAccessStream::new()
                .map_err(|_| ModuleError::new("E_RENDER", "Could not create PDF render stream."))?;
            page.RenderWithOptionsToStreamAsync(&stream, &options)
                .and_then(|op| op.join())
                .map_err(|_| ModuleError::new("E_RENDER", "PDF page rasterization failed."))?;
            let bytes = WinRtPdfBackend::read_all_stream(&stream);
            let _ = stream.Close();
            let bytes = bytes?;
            let (width, height) = parse_png_dimensions(&bytes)?;
            Ok(RenderedPng {
                bytes,
                width,
                height,
            })
        })();
        let _ = page.Close();
        render_result
    }
}

// --- Serialized document lifecycle & module state ---

struct DocLifecycle {
    closed: bool,
    cleaned: bool,
    active_renders: usize,
    next_render_seq: u64,
    rendered_files: VecDeque<PathBuf>,
}

struct OpenDocument {
    page_count: u32,
    cache_dir: PathBuf,
    lifecycle: Mutex<DocLifecycle>,
    /// Serializes page rendering on this document and holds the native document handle.
    backend: Mutex<Option<Box<dyn PdfDocumentBackend>>>,
}

impl OpenDocument {
    fn new(page_count: u32, cache_dir: PathBuf, backend: Box<dyn PdfDocumentBackend>) -> Self {
        Self {
            page_count,
            cache_dir,
            lifecycle: Mutex::new(DocLifecycle {
                closed: false,
                cleaned: false,
                active_renders: 0,
                next_render_seq: 1,
                rendered_files: VecDeque::new(),
            }),
            backend: Mutex::new(Some(backend)),
        }
    }

    fn cleanup_now(&self, backend_slot: &mut Option<Box<dyn PdfDocumentBackend>>) {
        *backend_slot = None;
        let files = {
            let mut life = self.lifecycle.lock().unwrap_or_else(|e| e.into_inner());
            life.cleaned = true;
            std::mem::take(&mut life.rendered_files)
        };
        for file in files {
            let _ = fs::remove_file(file);
        }
        let _ = fs::remove_dir_all(&self.cache_dir);
    }

    fn close(&self) {
        let should_clean_now = {
            let mut life = self.lifecycle.lock().unwrap_or_else(|e| e.into_inner());
            life.closed = true;
            if life.active_renders == 0 && !life.cleaned {
                life.cleaned = true;
                true
            } else {
                false
            }
        };
        if should_clean_now {
            let mut backend_slot = self.backend.lock().unwrap_or_else(|e| e.into_inner());
            self.cleanup_now(&mut backend_slot);
        }
    }

    fn render(&self, page_index: u32, max_edge: u32) -> Result<PdfPageResult, ModuleError> {
        let mut backend_slot = self.backend.lock().unwrap_or_else(|e| e.into_inner());
        let seq = {
            let mut life = self.lifecycle.lock().unwrap_or_else(|e| e.into_inner());
            if life.closed {
                if !life.cleaned {
                    drop(life);
                    self.cleanup_now(&mut backend_slot);
                }
                return Err(ModuleError::new("E_NOT_FOUND", "PDF document is closed."));
            }
            life.active_renders += 1;
            let seq = life.next_render_seq;
            life.next_render_seq = life.next_render_seq.saturating_add(1);
            seq
        };

        let rendered = match backend_slot.as_mut() {
            Some(doc) => doc.render_page(page_index, max_edge),
            None => Err(ModuleError::new("E_NOT_FOUND", "PDF document is closed.")),
        };

        let rendered = match rendered {
            Ok(data) => data,
            Err(err) => {
                let cleanup_after = {
                    let mut life = self.lifecycle.lock().unwrap_or_else(|e| e.into_inner());
                    life.active_renders = life.active_renders.saturating_sub(1);
                    life.closed && !life.cleaned
                };
                if cleanup_after {
                    self.cleanup_now(&mut backend_slot);
                }
                return Err(err);
            }
        };

        // Check cancellation before touching disk.
        let closed_before_write = {
            let mut life = self.lifecycle.lock().unwrap_or_else(|e| e.into_inner());
            if life.closed {
                life.active_renders = life.active_renders.saturating_sub(1);
                true
            } else {
                false
            }
        };
        if closed_before_write {
            self.cleanup_now(&mut backend_slot);
            return Err(ModuleError::new("E_NOT_FOUND", "PDF document is closed."));
        }

        let written = write_exclusive_png(&self.cache_dir, page_index, seq, &rendered.bytes);
        let (path, uri) = match written {
            Ok(pair) => pair,
            Err(err) => {
                let cleanup_after = {
                    let mut life = self.lifecycle.lock().unwrap_or_else(|e| e.into_inner());
                    life.active_renders = life.active_renders.saturating_sub(1);
                    life.closed && !life.cleaned
                };
                if cleanup_after {
                    self.cleanup_now(&mut backend_slot);
                }
                return Err(err);
            }
        };

        let (closed_after_write, evicted) = {
            let mut life = self.lifecycle.lock().unwrap_or_else(|e| e.into_inner());
            life.active_renders = life.active_renders.saturating_sub(1);
            life.rendered_files.push_back(path);
            if life.closed {
                (true, None)
            } else {
                let evicted = if life.rendered_files.len() > MAX_RENDERED_FILES_PER_DOC {
                    life.rendered_files.pop_front()
                } else {
                    None
                };
                (false, evicted)
            }
        };
        if let Some(old_path) = evicted {
            let _ = fs::remove_file(old_path);
        }
        if closed_after_write {
            self.cleanup_now(&mut backend_slot);
            return Err(ModuleError::new("E_NOT_FOUND", "PDF document is closed."));
        }

        Ok(PdfPageResult {
            uri,
            width: i64::from(rendered.width),
            height: i64::from(rendered.height),
        })
    }
}

impl Drop for OpenDocument {
    fn drop(&mut self) {
        let mut backend_slot = self.backend.lock().unwrap_or_else(|e| e.into_inner());
        let needs_cleanup = {
            let life = self.lifecycle.lock().unwrap_or_else(|e| e.into_inner());
            !life.cleaned || self.cache_dir.exists()
        };
        if needs_cleanup {
            self.cleanup_now(&mut backend_slot);
        }
    }
}

struct ModuleState {
    retired: bool,
    documents: HashMap<i64, Arc<OpenDocument>>,
}

pub struct PdfPagesModule {
    roots: AppRoots,
    backend: Arc<dyn PdfBackend>,
    state: Mutex<ModuleState>,
}

impl Default for PdfPagesModule {
    fn default() -> Self {
        Self::with_backend(
            AppRoots::from_app_directories(AppDirectories::current()),
            Arc::new(WinRtPdfBackend),
        )
    }
}

impl PdfPagesModule {
    fn with_backend(roots: AppRoots, backend: Arc<dyn PdfBackend>) -> Self {
        Self {
            roots,
            backend,
            state: Mutex::new(ModuleState {
                retired: false,
                documents: HashMap::new(),
            }),
        }
    }

    pub fn release_resources(&self) {
        let docs: Vec<Arc<OpenDocument>> = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            guard.retired = true;
            guard.documents.drain().map(|(_, doc)| doc).collect()
        };
        for doc in docs {
            doc.close();
        }
    }
}

impl Drop for PdfPagesModule {
    fn drop(&mut self) {
        self.release_resources();
    }
}

impl PdfPagesSpec for PdfPagesModule {
    fn open(&self, uri: String, password: String) -> Result<PdfOpenResult, ModuleError> {
        {
            let guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if guard.retired {
                return Err(ModuleError::new("E_CLOSED", "PdfPages module is closed."));
            }
            if guard.documents.len() >= MAX_OPEN_DOCUMENTS {
                return Err(ModuleError::new("E_LIMIT", "Too many open PDF documents."));
            }
        }

        let canonical_path = validate_local_pdf_uri(&uri, &self.roots)?;
        let bytes = read_bounded_pdf_bytes(&canonical_path, MAX_PDF_FILE_BYTES)?;
        let (page_count, document) = match self.backend.open(bytes, &password)? {
            OpenOutcome::PasswordRequired => {
                return Ok(PdfOpenResult {
                    documentId: 0,
                    pages: 0,
                    passwordRequired: true,
                });
            }
            OpenOutcome::Opened {
                page_count,
                document,
            } => {
                if page_count == 0 {
                    return Err(ModuleError::new(
                        "E_INVALID_PDF",
                        "PDF document has no pages.",
                    ));
                }
                (page_count, document)
            }
        };

        let document_id = NEXT_DOCUMENT_ID.fetch_add(1, Ordering::Relaxed);
        let cache_dir = create_handle_cache_dir(&self.roots.cache, document_id)?;
        let open_doc = Arc::new(OpenDocument::new(page_count, cache_dir, document));

        {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if guard.retired {
                drop(guard);
                open_doc.close();
                return Err(ModuleError::new("E_CLOSED", "PdfPages module is closed."));
            }
            if guard.documents.len() >= MAX_OPEN_DOCUMENTS {
                drop(guard);
                open_doc.close();
                return Err(ModuleError::new("E_LIMIT", "Too many open PDF documents."));
            }
            guard.documents.insert(document_id, open_doc);
        }

        Ok(PdfOpenResult {
            documentId: document_id,
            pages: i64::from(page_count),
            passwordRequired: false,
        })
    }

    fn render(
        &self,
        document_id: i64,
        page: i64,
        max_edge: i64,
    ) -> Result<PdfPageResult, ModuleError> {
        if document_id <= 0 {
            return Err(ModuleError::new("E_NOT_FOUND", "Unknown PDF document id."));
        }
        let clamped_edge = clamp_render_max_edge(max_edge)?;
        let doc = {
            let guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            guard.documents.get(&document_id).cloned()
        }
        .ok_or_else(|| ModuleError::new("E_NOT_FOUND", "Unknown PDF document id."))?;

        if page < 0 || page >= i64::from(doc.page_count) {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "PDF page index is out of bounds.",
            ));
        }
        doc.render(page as u32, clamped_edge)
    }

    fn close(&self, document_id: i64) -> Result<(), ModuleError> {
        if document_id <= 0 {
            return Ok(());
        }
        let doc = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            guard.documents.remove(&document_id)
        };
        if let Some(doc) = doc {
            doc.close();
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Barrier;
    use std::sync::atomic::AtomicUsize;
    use windows::Graphics::Imaging::{
        BitmapAlphaMode, BitmapDecoder, BitmapPixelFormat, ColorManagementMode, ExifOrientationMode,
    };

    fn temp_roots(label: &str) -> (PathBuf, AppRoots, PathBuf) {
        let base = std::env::temp_dir().join(format!(
            "bake-pdf-pages-test-{label}-{}-{}",
            std::process::id(),
            NEXT_CACHE_NONCE.fetch_add(1, Ordering::Relaxed)
        ));
        let docs = base.join("documents");
        let cache = base.join("cache");
        let temp = base.join("temp");
        let outside = base.join("outside");
        fs::create_dir_all(&docs).unwrap();
        fs::create_dir_all(&cache).unwrap();
        fs::create_dir_all(&temp).unwrap();
        fs::create_dir_all(&outside).unwrap();
        (
            base,
            AppRoots {
                documents: docs,
                cache,
                temporary: temp,
            },
            outside,
        )
    }

    /// Builds a minimal valid 2-page PDF 1.4 in memory:
    /// - Page 0: MediaBox 200x400, no rotation (portrait 200x400) with a dark square near (10, 10).
    /// - Page 1: MediaBox 200x400, /Rotate 90 (landscape 400x200) with the same content stream.
    fn synthetic_two_page_pdf() -> Vec<u8> {
        let stream_body = b"0 0 0 rg 10 10 40 40 re f";
        let objects: Vec<String> = vec![
            "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n".into(),
            "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n".into(),
            "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 400] /Contents 5 0 R >>\nendobj\n".into(),
            "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 400] /Rotate 90 /Contents 5 0 R >>\nendobj\n".into(),
            format!(
                "5 0 obj\n<< /Length {} >>\nstream\n{}\nendstream\nendobj\n",
                stream_body.len(),
                std::str::from_utf8(stream_body).unwrap()
            ),
        ];

        let mut pdf = Vec::new();
        pdf.extend_from_slice(b"%PDF-1.4\n");
        let mut offsets = Vec::with_capacity(objects.len());
        for obj in &objects {
            offsets.push(pdf.len());
            pdf.extend_from_slice(obj.as_bytes());
        }
        let xref_offset = pdf.len();
        pdf.extend_from_slice(format!("xref\n0 {}\n", objects.len() + 1).as_bytes());
        pdf.extend_from_slice(b"0000000000 65535 f \n");
        for off in offsets {
            pdf.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
        }
        pdf.extend_from_slice(
            format!(
                "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n",
                objects.len() + 1
            )
            .as_bytes(),
        );
        pdf
    }

    fn minimal_png_header_bytes(width: u32, height: u32) -> Vec<u8> {
        let mut out = Vec::with_capacity(33);
        out.extend_from_slice(&PNG_SIGNATURE);
        out.extend_from_slice(&13u32.to_be_bytes());
        out.extend_from_slice(b"IHDR");
        out.extend_from_slice(&width.to_be_bytes());
        out.extend_from_slice(&height.to_be_bytes());
        out.extend_from_slice(&[8, 6, 0, 0, 0]);
        out.extend_from_slice(&[0; 4]);
        out
    }

    struct FakePdfBackend {
        required_password: Option<String>,
        pages: Vec<(f64, f64)>,
        corrupt: bool,
        render_calls: Arc<AtomicUsize>,
        enter_barrier: Option<Arc<Barrier>>,
        release_barrier: Option<Arc<Barrier>>,
    }

    struct FakePdfDocument {
        pages: Vec<(f64, f64)>,
        render_calls: Arc<AtomicUsize>,
        enter_barrier: Option<Arc<Barrier>>,
        release_barrier: Option<Arc<Barrier>>,
    }

    impl PdfBackend for FakePdfBackend {
        fn open(&self, _bytes: Vec<u8>, password: &str) -> Result<OpenOutcome, ModuleError> {
            if self.corrupt {
                return Err(ModuleError::new("E_INVALID_PDF", "Corrupt PDF."));
            }
            if let Some(expected) = &self.required_password {
                if password != expected {
                    return Ok(OpenOutcome::PasswordRequired);
                }
            }
            Ok(OpenOutcome::Opened {
                page_count: self.pages.len() as u32,
                document: Box::new(FakePdfDocument {
                    pages: self.pages.clone(),
                    render_calls: self.render_calls.clone(),
                    enter_barrier: self.enter_barrier.clone(),
                    release_barrier: self.release_barrier.clone(),
                }),
            })
        }
    }

    impl PdfDocumentBackend for FakePdfDocument {
        fn render_page(
            &mut self,
            page_index: u32,
            max_edge: u32,
        ) -> Result<RenderedPng, ModuleError> {
            self.render_calls.fetch_add(1, Ordering::SeqCst);
            if let Some(b) = &self.enter_barrier {
                b.wait();
            }
            if let Some(b) = &self.release_barrier {
                b.wait();
            }
            let (pw, ph) = self.pages[page_index as usize];
            let (w, h) = compute_render_size(pw, ph, max_edge)?;
            Ok(RenderedPng {
                bytes: minimal_png_header_bytes(w, h),
                width: w,
                height: h,
            })
        }
    }

    #[test]
    fn rejects_network_and_outside_app_root_uris() {
        let (base, roots, outside) = temp_roots("policy");
        let outside_pdf = outside.join("secret.pdf");
        fs::write(&outside_pdf, b"%PDF-1.4\n").unwrap();

        let module = PdfPagesModule::with_backend(
            roots.clone(),
            Arc::new(FakePdfBackend {
                required_password: None,
                pages: vec![(200.0, 400.0)],
                corrupt: false,
                render_calls: Arc::new(AtomicUsize::new(0)),
                enter_barrier: None,
                release_barrier: None,
            }),
        );

        assert!(
            module
                .open("https://example.com/a.pdf".into(), String::new())
                .is_err()
        );
        assert!(
            module
                .open(outside_pdf.to_string_lossy().into_owned(), String::new())
                .is_err()
        );
        assert!(
            module
                .open(file_address(&outside_pdf).unwrap(), String::new())
                .is_err()
        );
        // Directory traversal out of cache must be rejected.
        let escaped = format!(
            "{}/../outside/secret.pdf",
            file_address(&roots.cache).unwrap().trim_end_matches('/')
        );
        assert!(module.open(escaped, String::new()).is_err());

        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn password_required_wrong_and_correct_without_leaking_credentials() {
        let (base, roots, _) = temp_roots("password");
        let src = roots.temporary.join("locked.pdf");
        fs::write(&src, b"%PDF-1.4\n").unwrap();
        let src_uri = file_address(&src).unwrap();

        let module = PdfPagesModule::with_backend(
            roots.clone(),
            Arc::new(FakePdfBackend {
                required_password: Some("top-secret-pw".into()),
                pages: vec![(612.0, 792.0)],
                corrupt: false,
                render_calls: Arc::new(AtomicUsize::new(0)),
                enter_barrier: None,
                release_barrier: None,
            }),
        );

        let missing = module.open(src_uri.clone(), String::new()).unwrap();
        assert_eq!(
            (missing.documentId, missing.pages, missing.passwordRequired),
            (0, 0, true)
        );

        let wrong = module.open(src_uri.clone(), "wrong-pw".into()).unwrap();
        assert_eq!(
            (wrong.documentId, wrong.pages, wrong.passwordRequired),
            (0, 0, true)
        );
        // No per-handle cache directory should have been created on failed password attempts.
        assert!(!roots.cache.join(CACHE_SUBDIR).exists());

        let opened = module.open(src_uri, "top-secret-pw".into()).unwrap();
        assert!(opened.documentId > 0);
        assert_eq!(opened.pages, 1);
        assert!(!opened.passwordRequired);
        module.close(opened.documentId).unwrap();
        module.close(opened.documentId).unwrap();

        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn render_bounds_clamping_unique_cache_files_and_idempotent_cleanup() {
        let (base, roots, _) = temp_roots("bounds");
        let src = roots.documents.join("sample.pdf");
        fs::write(&src, b"%PDF-1.4\n").unwrap();
        let src_uri = file_address(&src).unwrap();
        let unrelated = roots.cache.join("keep-me.txt");
        fs::write(&unrelated, b"keep").unwrap();

        let module = PdfPagesModule::with_backend(
            roots.clone(),
            Arc::new(FakePdfBackend {
                required_password: None,
                pages: vec![(200.0, 400.0), (400.0, 200.0)],
                corrupt: false,
                render_calls: Arc::new(AtomicUsize::new(0)),
                enter_barrier: None,
                release_barrier: None,
            }),
        );

        let doc = module.open(src_uri.clone(), String::new()).unwrap();
        assert!(module.render(doc.documentId, -1, 1024).is_err());
        assert!(module.render(doc.documentId, 2, 1024).is_err());
        assert!(module.render(doc.documentId, 0, 0).is_err());

        // maxEdge > 2048 clamps to 2048 while preserving aspect ratio.
        let p0 = module.render(doc.documentId, 0, 4096).unwrap();
        assert_eq!((p0.width, p0.height), (1024, 2048));
        assert_ne!(p0.uri, src_uri);
        let p0_path = PathBuf::from(&*file_path(&p0.uri).unwrap());
        assert!(p0_path.is_file());

        // Second render produces a distinct unique PNG path.
        let p0_again = module.render(doc.documentId, 0, 512).unwrap();
        assert_eq!((p0_again.width, p0_again.height), (256, 512));
        assert_ne!(p0_again.uri, p0.uri);
        let p0_again_path = PathBuf::from(&*file_path(&p0_again.uri).unwrap());
        assert!(p0_again_path.is_file());

        let handle_dir = p0_path.parent().unwrap().to_path_buf();
        module.close(doc.documentId).unwrap();
        module.close(doc.documentId).unwrap();
        assert!(!p0_path.exists());
        assert!(!p0_again_path.exists());
        assert!(!handle_dir.exists());
        assert!(src.is_file());
        assert!(unrelated.is_file());
        assert!(module.render(doc.documentId, 0, 512).is_err());

        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn close_during_inflight_render_cleans_up_without_file_leak() {
        let (base, roots, _) = temp_roots("race");
        let src = roots.cache.join("race.pdf");
        fs::write(&src, b"%PDF-1.4\n").unwrap();
        let src_uri = file_address(&src).unwrap();

        let entered = Arc::new(Barrier::new(2));
        let release = Arc::new(Barrier::new(2));
        let module = Arc::new(PdfPagesModule::with_backend(
            roots.clone(),
            Arc::new(FakePdfBackend {
                required_password: None,
                pages: vec![(300.0, 600.0)],
                corrupt: false,
                render_calls: Arc::new(AtomicUsize::new(0)),
                enter_barrier: Some(entered.clone()),
                release_barrier: Some(release.clone()),
            }),
        ));

        let doc = module.open(src_uri, String::new()).unwrap();
        let doc_id = doc.documentId;
        let mod_bg = module.clone();
        let handle = std::thread::spawn(move || mod_bg.render(doc_id, 0, 600));

        entered.wait();
        module.close(doc_id).unwrap();
        release.wait();

        assert!(handle.join().unwrap().is_err());
        let pdf_cache_root = roots.cache.join(CACHE_SUBDIR);
        let remaining: Vec<_> = fs::read_dir(&pdf_cache_root)
            .unwrap()
            .filter_map(Result::ok)
            .collect();
        assert!(remaining.is_empty());

        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn winrt_renders_synthetic_rotated_pdf_with_white_background_and_cleans_on_drop() {
        let (base, roots, _) = temp_roots("winrt");
        let src = roots.cache.join("synthetic doc.pdf");
        fs::write(&src, synthetic_two_page_pdf()).unwrap();
        let src_uri = file_address(&src).unwrap();

        let bad = roots.cache.join("corrupt.pdf");
        fs::write(&bad, b"not a valid pdf file").unwrap();

        let decode_rgba = |path: &Path| -> Vec<u8> {
            let png_bytes = fs::read(path).unwrap();
            let stream = WinRtPdfBackend::stream_from_bytes(&png_bytes).unwrap();
            let decoder = BitmapDecoder::CreateAsync(&stream).unwrap().join().unwrap();
            decoder
                .GetPixelDataTransformedAsync(
                    BitmapPixelFormat::Rgba8,
                    BitmapAlphaMode::Straight,
                    &windows::Graphics::Imaging::BitmapTransform::new().unwrap(),
                    ExifOrientationMode::IgnoreExifOrientation,
                    ColorManagementMode::DoNotColorManage,
                )
                .unwrap()
                .join()
                .unwrap()
                .DetachPixelData()
                .unwrap()
                .to_vec()
        };
        let pixel_at = |rgba: &[u8], width: i64, x: usize, y: usize| -> [u8; 4] {
            let off = (y * (width as usize) + x) * 4;
            [rgba[off], rgba[off + 1], rgba[off + 2], rgba[off + 3]]
        };

        let rendered_dir;
        {
            let module = PdfPagesModule::with_backend(roots.clone(), Arc::new(WinRtPdfBackend));
            assert!(
                module
                    .open(file_address(&bad).unwrap(), String::new())
                    .is_err()
            );

            let opened = module.open(src_uri.clone(), String::new()).unwrap();
            assert!(opened.documentId > 0);
            assert_eq!(opened.pages, 2);
            assert!(!opened.passwordRequired);

            // Page 0: 200x400 portrait rendered with maxEdge 4096 -> clamped to 1024x2048.
            let p0 = module.render(opened.documentId, 0, 4096).unwrap();
            assert_eq!((p0.width, p0.height), (1024, 2048));
            assert_ne!(p0.uri, src_uri);
            let p0_path = PathBuf::from(&*file_path(&p0.uri).unwrap());
            assert!(p0_path.is_file());
            rendered_dir = p0_path.parent().unwrap().to_path_buf();

            let p0_rgba = decode_rgba(&p0_path);
            // Unpainted top-right corner must be opaque white.
            assert_eq!(
                pixel_at(&p0_rgba, p0.width, (p0.width as usize) - 1, 0),
                [255, 255, 255, 255]
            );
            // Black square [10..50, 10..50] in bottom-left PDF coordinates -> ~(154, 1894).
            assert_eq!(pixel_at(&p0_rgba, p0.width, 154, 1894), [0, 0, 0, 255]);

            // Page 1: MediaBox 200x400 with /Rotate 90 -> landscape 400x200 at maxEdge 400.
            let p1 = module.render(opened.documentId, 1, 400).unwrap();
            assert_eq!((p1.width, p1.height), (400, 200));
            assert_ne!(p1.uri, p0.uri);
            let p1_path = PathBuf::from(&*file_path(&p1.uri).unwrap());
            assert!(p1_path.is_file());
            let p1_rgba = decode_rgba(&p1_path);
            // Rotating 90 deg CW moves bottom-left [10..50, 10..50] to top-left ~(30, 30).
            assert_eq!(pixel_at(&p1_rgba, p1.width, 30, 30), [0, 0, 0, 255]);
            assert_eq!(pixel_at(&p1_rgba, p1.width, 370, 170), [255, 255, 255, 255]);
            // Leave open to verify Drop cleans up the per-handle cache dir.
        }

        assert!(!rendered_dir.exists());
        assert!(src.is_file());
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn password_hresult_classification_and_open_document_limit() {
        assert!(is_password_hresult(HRESULT(HRESULT_ERROR_WRONG_PASSWORD)));
        assert!(is_password_hresult(HRESULT(HRESULT_ERROR_INVALID_PASSWORD)));
        assert!(!is_password_hresult(HRESULT(0x8000_4005_u32 as i32)));

        let (base, roots, _) = temp_roots("limit");
        let src = roots.cache.join("limit.pdf");
        fs::write(&src, b"%PDF-1.4\n").unwrap();
        let src_uri = file_address(&src).unwrap();

        let module = PdfPagesModule::with_backend(
            roots.clone(),
            Arc::new(FakePdfBackend {
                required_password: None,
                pages: vec![(100.0, 100.0)],
                corrupt: false,
                render_calls: Arc::new(AtomicUsize::new(0)),
                enter_barrier: None,
                release_barrier: None,
            }),
        );

        let mut ids = Vec::new();
        for _ in 0..MAX_OPEN_DOCUMENTS {
            ids.push(
                module
                    .open(src_uri.clone(), String::new())
                    .unwrap()
                    .documentId,
            );
        }
        assert!(module.open(src_uri.clone(), String::new()).is_err());

        module.close(ids.pop().unwrap()).unwrap();
        let reopened = module.open(src_uri, String::new()).unwrap();
        assert!(reopened.documentId > 0);
        ids.push(reopened.documentId);
        for id in ids {
            module.close(id).unwrap();
        }
        let _ = fs::remove_dir_all(base);
    }
}
