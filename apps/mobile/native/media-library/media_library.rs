// MediaLibrary on Windows: Win32 Save As dialog with media MIME filtering, explicit overwrite
// confirmation, non-clobbering staged copy, and source preservation.
// Spec: MediaLibrary.native.ts next to this file.

use crate::media_library_spec::*;
use bake_runtime::file_address::{file_path, is_file_address};
use bake_runtime::modules::ModuleError;
use std::fs::{self, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum MediaKind {
    Image,
    Video,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct MediaType {
    kind: MediaKind,
    label: &'static str,
    primary_ext: &'static str,
    allowed_exts: &'static [&'static str],
}

impl MediaType {
    fn dialog_title(self) -> &'static str {
        match self.kind {
            MediaKind::Image => "Save Image",
            MediaKind::Video => "Save Video",
        }
    }

    fn fallback_stem(self) -> &'static str {
        match self.kind {
            MediaKind::Image => "image",
            MediaKind::Video => "video",
        }
    }

    fn filter_pattern(self) -> String {
        self.allowed_exts.iter().map(|ext| format!("*.{ext}")).collect::<Vec<_>>().join(";")
    }

    fn filter_wide(self) -> Vec<u16> {
        let pattern = self.filter_pattern();
        let display = format!("{} ({pattern})", self.label);
        build_filter(&[(&display, &pattern)])
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct SaveDialogRequest {
    title: &'static str,
    suggested_name: String,
    filter: Vec<u16>,
    def_ext: &'static str,
}

trait SaveDialog: Send + Sync + 'static {
    fn choose_destination(&self, request: &SaveDialogRequest) -> Result<Option<PathBuf>, ModuleError>;
}

struct Win32SaveDialog;

impl SaveDialog for Win32SaveDialog {
    fn choose_destination(&self, request: &SaveDialogRequest) -> Result<Option<PathBuf>, ModuleError> {
        win32::save_file_dialog(request)
    }
}

pub struct MediaLibraryModule {
    dialog: Box<dyn SaveDialog>,
}

impl Default for MediaLibraryModule {
    fn default() -> Self {
        Self { dialog: Box::new(Win32SaveDialog) }
    }
}

impl MediaLibraryModule {
    #[cfg(test)]
    fn with_dialog(dialog: impl SaveDialog) -> Self {
        Self { dialog: Box::new(dialog) }
    }

    fn save_with_copier<F>(&self, uri: String, mime_type: String, name: String, copy: F) -> Result<bool, ModuleError>
    where
        F: FnOnce(&Path, &Path) -> io::Result<()>,
    {
        let media = parse_media_mime(&mime_type)?;
        let source = resolve_source_path(&uri)?;
        validate_source_file(&source, &uri)?;

        let request = SaveDialogRequest {
            title: media.dialog_title(),
            suggested_name: suggested_file_name(&name, media),
            filter: media.filter_wide(),
            def_ext: media.primary_ext,
        };

        let Some(destination) = self.dialog.choose_destination(&request)? else {
            return Ok(false);
        };
        if destination.as_os_str().is_empty() {
            return Ok(false);
        }

        copy_preserving_existing(&source, &destination, copy)
            .map_err(|e| ModuleError::new("E_FAILED", format!("MediaLibrary.save: {e}")))?;
        Ok(true)
    }
}

impl MediaLibrarySpec for MediaLibraryModule {
    fn save(&self, uri: String, mime_type: String, name: String) -> Result<bool, ModuleError> {
        self.save_with_copier(uri, mime_type, name, stream_copy_file)
    }
}

fn base_mime_type(mime_type: &str) -> String {
    mime_type.split(';').next().unwrap_or("").trim().to_ascii_lowercase()
}

fn parse_media_mime(mime_type: &str) -> Result<MediaType, ModuleError> {
    const TABLE: &[(&str, MediaType)] = &[
        ("image/png", MediaType { kind: MediaKind::Image, label: "PNG Image", primary_ext: "png", allowed_exts: &["png"] }),
        ("image/jpeg", MediaType { kind: MediaKind::Image, label: "JPEG Image", primary_ext: "jpg", allowed_exts: &["jpg", "jpeg"] }),
        ("image/jpg", MediaType { kind: MediaKind::Image, label: "JPEG Image", primary_ext: "jpg", allowed_exts: &["jpg", "jpeg"] }),
        ("image/gif", MediaType { kind: MediaKind::Image, label: "GIF Image", primary_ext: "gif", allowed_exts: &["gif"] }),
        ("image/webp", MediaType { kind: MediaKind::Image, label: "WebP Image", primary_ext: "webp", allowed_exts: &["webp"] }),
        ("image/heic", MediaType { kind: MediaKind::Image, label: "HEIC Image", primary_ext: "heic", allowed_exts: &["heic"] }),
        ("image/heif", MediaType { kind: MediaKind::Image, label: "HEIF Image", primary_ext: "heif", allowed_exts: &["heif"] }),
        ("image/avif", MediaType { kind: MediaKind::Image, label: "AVIF Image", primary_ext: "avif", allowed_exts: &["avif"] }),
        ("image/bmp", MediaType { kind: MediaKind::Image, label: "BMP Image", primary_ext: "bmp", allowed_exts: &["bmp"] }),
        ("image/tiff", MediaType { kind: MediaKind::Image, label: "TIFF Image", primary_ext: "tiff", allowed_exts: &["tiff", "tif"] }),
        ("video/mp4", MediaType { kind: MediaKind::Video, label: "MP4 Video", primary_ext: "mp4", allowed_exts: &["mp4"] }),
        ("video/quicktime", MediaType { kind: MediaKind::Video, label: "QuickTime Video", primary_ext: "mov", allowed_exts: &["mov"] }),
        ("video/x-m4v", MediaType { kind: MediaKind::Video, label: "M4V Video", primary_ext: "m4v", allowed_exts: &["m4v"] }),
        ("video/webm", MediaType { kind: MediaKind::Video, label: "WebM Video", primary_ext: "webm", allowed_exts: &["webm"] }),
        ("video/x-matroska", MediaType { kind: MediaKind::Video, label: "Matroska Video", primary_ext: "mkv", allowed_exts: &["mkv"] }),
        ("video/3gpp", MediaType { kind: MediaKind::Video, label: "3GP Video", primary_ext: "3gp", allowed_exts: &["3gp"] }),
        ("video/ogg", MediaType { kind: MediaKind::Video, label: "Ogg Video", primary_ext: "ogv", allowed_exts: &["ogv"] }),
    ];
    let base = base_mime_type(mime_type);
    TABLE
        .iter()
        .find_map(|(mime, media)| (*mime == base).then_some(*media))
        .ok_or_else(|| {
            ModuleError::new(
                "E_ARGUMENT",
                format!("MediaLibrary.save: unsupported media MIME type \"{mime_type}\""),
            )
        })
}

fn has_uri_scheme(raw: &str) -> bool {
    let Some((scheme, _)) = raw.split_once(':') else {
        return false;
    };
    let mut chars = scheme.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    // Keep Windows drive paths like `C:\...` distinct from URI schemes.
    if scheme.len() == 1 && first.is_ascii_alphabetic() {
        return false;
    }
    first.is_ascii_alphabetic() && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
}

fn resolve_source_path(raw: &str) -> Result<PathBuf, ModuleError> {
    if raw.is_empty() {
        return Err(ModuleError::new("E_ARGUMENT", "MediaLibrary.save: URI must not be empty"));
    }
    if raw.contains('\0') {
        return Err(ModuleError::new("E_ARGUMENT", "MediaLibrary.save: URI must not contain NUL byte"));
    }
    if is_file_address(raw) {
        return match file_path(raw) {
            Ok(path) => Ok(PathBuf::from(&*path)),
            Err(why) => Err(ModuleError::new("E_ARGUMENT", format!("MediaLibrary.save: {why}: \"{raw}\""))),
        };
    }
    if raw.contains("://") || has_uri_scheme(raw) {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            format!("MediaLibrary.save: unsupported URI scheme in \"{raw}\""),
        ));
    }
    Ok(PathBuf::from(raw))
}

fn validate_source_file(source: &Path, raw_uri: &str) -> Result<(), ModuleError> {
    let meta = match fs::metadata(source) {
        Ok(meta) => meta,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return Err(ModuleError::new(
                "E_NOT_FOUND",
                format!("MediaLibrary.save: \"{raw_uri}\" does not exist"),
            ));
        }
        Err(e) => {
            return Err(ModuleError::new("E_FAILED", format!("MediaLibrary.save: {e}")));
        }
    };
    if meta.is_file() && meta.len() == 0 {
        return Err(ModuleError::new("E_ARGUMENT", "The media file is empty"));
    }
    if !meta.is_file() {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            format!("MediaLibrary.save: \"{raw_uri}\" is not a file"),
        ));
    }
    Ok(())
}

fn is_windows_reserved_stem(stem: &str) -> bool {
    const DEVICES: [&str; 6] = ["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"];
    let head = stem.split('.').next().unwrap_or_default().trim_end_matches(' ');
    let port = head
        .get(..3)
        .is_some_and(|start| start.eq_ignore_ascii_case("COM") || start.eq_ignore_ascii_case("LPT"))
        && matches!(&head[3..], "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³");
    port || DEVICES.iter().any(|device| head.eq_ignore_ascii_case(device))
}

fn suggested_file_name(raw_name: &str, media: MediaType) -> String {
    const MAX_UTF16_UNITS: usize = 200;

    let leaf = raw_name.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = leaf
        .chars()
        .map(|c| {
            let cp = c as u32;
            if cp < 0x20 || (0x7F..=0x9F).contains(&cp) || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
            {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches([' ', '.']);

    let (raw_stem, ext) = match trimmed.rsplit_once('.') {
        Some((stem, ext))
            if !stem.is_empty()
                && !ext.is_empty()
                && ext.len() <= 16
                && ext.bytes().all(|b| b.is_ascii_alphanumeric())
                && media.allowed_exts.iter().any(|allowed| ext.eq_ignore_ascii_case(allowed)) =>
        {
            (stem, ext.to_ascii_lowercase())
        }
        _ => (trimmed, media.primary_ext.to_string()),
    };

    let stem_clean = raw_stem.trim().trim_end_matches([' ', '.']);
    let mut stem = if stem_clean.is_empty() || stem_clean.chars().all(|c| c == '.') {
        media.fallback_stem().to_string()
    } else {
        stem_clean.to_string()
    };

    if is_windows_reserved_stem(&stem) {
        stem.insert(0, '_');
    }

    let suffix = format!(".{ext}");
    let suffix_units = suffix.encode_utf16().count();
    let max_stem_units = MAX_UTF16_UNITS.saturating_sub(suffix_units);
    if stem.encode_utf16().count() > max_stem_units {
        let mut short = String::new();
        let mut units = 0;
        for ch in stem.chars() {
            let need = ch.len_utf16();
            if units + need > max_stem_units {
                break;
            }
            short.push(ch);
            units += need;
        }
        let short = short.trim_end_matches([' ', '.']);
        stem = if short.is_empty() || short.chars().all(|c| c == '.') {
            media.fallback_stem().to_string()
        } else if is_windows_reserved_stem(short) {
            format!("_{short}")
        } else {
            short.to_string()
        };
    }

    format!("{stem}{suffix}")
}

fn build_filter(entries: &[(&str, &str)]) -> Vec<u16> {
    let mut out = Vec::new();
    for (label, pattern) in entries {
        out.extend(label.encode_utf16());
        out.push(0);
        out.extend(pattern.encode_utf16());
        out.push(0);
    }
    out.push(0);
    out
}

fn same_existing_file(source: &Path, destination: &Path) -> bool {
    let Ok(src) = fs::canonicalize(source) else {
        return false;
    };
    let Ok(dst) = fs::canonicalize(destination) else {
        return false;
    };
    src == dst
}

fn stream_copy_file(source: &Path, temp_dest: &Path) -> io::Result<()> {
    let mut reader = fs::File::open(source)?;
    let mut writer = OpenOptions::new().write(true).truncate(true).open(temp_dest)?;
    io::copy(&mut reader, &mut writer)?;
    writer.sync_data()?;
    Ok(())
}

struct TempFileGuard {
    path: PathBuf,
    armed: bool,
}

impl TempFileGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn create_staging_file(parent: &Path, destination: &Path) -> io::Result<PathBuf> {
    let name = destination.file_name().unwrap_or_default().to_string_lossy();
    let hash = name.bytes().fold(5381u64, |sum, byte| sum.wrapping_mul(33).wrapping_add(byte.into()));
    let pid = std::process::id();
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos() as u64;

    for attempt in 0u64..64 {
        let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(format!(".bake-save-{pid}-{hash:x}-{:x}.tmp", stamp ^ seq ^ attempt));
        match OpenOptions::new().write(true).create_new(true).open(&candidate) {
            Ok(_) => return Ok(candidate),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(io::Error::new(io::ErrorKind::AlreadyExists, "unable to allocate staging file"))
}

fn rename_with_retry(from: &Path, to: &Path) -> io::Result<()> {
    const ACCESS_DENIED: i32 = 5;
    const SHARING_VIOLATION: i32 = 32;
    let mut pause = Duration::from_millis(1);
    loop {
        match fs::rename(from, to) {
            Err(e)
                if matches!(e.raw_os_error(), Some(ACCESS_DENIED | SHARING_VIOLATION))
                    && pause.as_millis() < 512 =>
            {
                std::thread::sleep(pause);
                pause *= 2;
            }
            done => return done,
        }
    }
}

fn copy_preserving_existing<F>(source: &Path, destination: &Path, copy: F) -> io::Result<()>
where
    F: FnOnce(&Path, &Path) -> io::Result<()>,
{
    if fs::metadata(destination).is_ok_and(|meta| meta.is_dir()) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "destination is a directory"));
    }

    // The preview may disappear as soon as the caller receives our result.
    if same_existing_file(source, destination) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "choose a different destination"));
    }

    let parent = destination
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "destination has no parent directory"))?;
    if !parent.is_dir() {
        return Err(io::Error::new(io::ErrorKind::NotFound, "destination directory does not exist"));
    }

    let staging = create_staging_file(parent, destination)?;
    let mut guard = TempFileGuard::new(staging.clone());

    copy(source, &staging)?;
    rename_with_retry(&staging, destination)?;
    guard.disarm();
    Ok(())
}

mod win32 {
    use super::SaveDialogRequest;
    use bake_runtime::modules::ModuleError;
    use std::ffi::{OsString, c_void};
    use std::os::windows::ffi::OsStringExt;
    use std::path::PathBuf;

    pub const OFN_OVERWRITEPROMPT: u32 = 0x0000_0002;
    pub const OFN_NOCHANGEDIR: u32 = 0x0000_0008;
    pub const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    pub const OFN_NOREADONLYRETURN: u32 = 0x0000_8000;
    pub const OFN_EXPLORER: u32 = 0x0008_0000;
    pub const SAVE_FLAGS: u32 =
        OFN_EXPLORER | OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_NOREADONLYRETURN;

    #[repr(C)]
    struct OpenFileNameW {
        struct_size: u32,
        hwnd_owner: *mut c_void,
        hinstance: *mut c_void,
        filter: *const u16,
        custom_filter: *mut u16,
        max_custom_filter: u32,
        filter_index: u32,
        file: *mut u16,
        max_file: u32,
        file_title: *mut u16,
        max_file_title: u32,
        initial_dir: *const u16,
        title: *const u16,
        flags: u32,
        file_offset: u16,
        file_extension: u16,
        def_ext: *const u16,
        cust_data: isize,
        hook: *mut c_void,
        template_name: *const u16,
        pv_reserved: *mut c_void,
        dw_reserved: u32,
        flags_ex: u32,
    }

    #[link(name = "comdlg32")]
    unsafe extern "system" {
        fn GetSaveFileNameW(ofn: *mut OpenFileNameW) -> i32;
        fn CommDlgExtendedError() -> u32;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn prepare_file_buffer(suggested_name: &str, capacity: usize) -> Vec<u16> {
        let mut buf = vec![0u16; capacity.max(2)];
        let limit = buf.len() - 1;
        for (slot, unit) in buf.iter_mut().take(limit).zip(suggested_name.encode_utf16()) {
            *slot = unit;
        }
        buf
    }

    pub fn decode_selected_path(buf: &[u16]) -> Option<PathBuf> {
        let len = buf.iter().position(|&unit| unit == 0).unwrap_or(buf.len());
        if len == 0 {
            return None;
        }
        Some(PathBuf::from(OsString::from_wide(&buf[..len])))
    }

    pub fn save_file_dialog(request: &SaveDialogRequest) -> Result<Option<PathBuf>, ModuleError> {
        let mut buf = prepare_file_buffer(&request.suggested_name, 32768);
        let title = wide(request.title);
        let def_ext = wide(request.def_ext);
        let mut ofn = OpenFileNameW {
            struct_size: std::mem::size_of::<OpenFileNameW>() as u32,
            hwnd_owner: std::ptr::null_mut(),
            hinstance: std::ptr::null_mut(),
            filter: request.filter.as_ptr(),
            custom_filter: std::ptr::null_mut(),
            max_custom_filter: 0,
            filter_index: 1,
            file: buf.as_mut_ptr(),
            max_file: buf.len() as u32,
            file_title: std::ptr::null_mut(),
            max_file_title: 0,
            initial_dir: std::ptr::null(),
            title: title.as_ptr(),
            flags: SAVE_FLAGS,
            file_offset: 0,
            file_extension: 0,
            def_ext: def_ext.as_ptr(),
            cust_data: 0,
            hook: std::ptr::null_mut(),
            template_name: std::ptr::null(),
            pv_reserved: std::ptr::null_mut(),
            dw_reserved: 0,
            flags_ex: 0,
        };
        if unsafe { GetSaveFileNameW(&mut ofn) } == 0 {
            let err = unsafe { CommDlgExtendedError() };
            if err == 0 {
                return Ok(None);
            }
            return Err(ModuleError::new(
                "E_FAILED",
                format!("MediaLibrary.save: Save dialog failed (0x{err:04X})"),
            ));
        }
        Ok(decode_selected_path(&buf))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_runtime::file_address::file_address;
    use std::sync::{Arc, Mutex};

    struct TestDir(PathBuf);

    impl TestDir {
        fn new(label: &str) -> Self {
            let seq = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
            let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
            let dir = std::env::temp_dir().join(format!(
                "bake-media-library-test-{label}-{}-{stamp}-{seq}",
                std::process::id()
            ));
            fs::create_dir_all(&dir).expect("create temp test dir");
            Self(dir)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    struct StubDialog {
        captured: Arc<Mutex<Vec<SaveDialogRequest>>>,
        outcome: Mutex<Option<Result<Option<PathBuf>, ModuleError>>>,
    }

    impl StubDialog {
        fn returning(outcome: Result<Option<PathBuf>, ModuleError>) -> (Self, Arc<Mutex<Vec<SaveDialogRequest>>>) {
            let captured = Arc::new(Mutex::new(Vec::new()));
            (
                Self {
                    captured: captured.clone(),
                    outcome: Mutex::new(Some(outcome)),
                },
                captured,
            )
        }
    }

    impl SaveDialog for StubDialog {
        fn choose_destination(&self, request: &SaveDialogRequest) -> Result<Option<PathBuf>, ModuleError> {
            self.captured.lock().unwrap().push(request.clone());
            self.outcome
                .lock()
                .unwrap()
                .take()
                .expect("StubDialog called more than once")
        }
    }

    fn decode_filter(wide: &[u16]) -> Vec<String> {
        let mut parts = Vec::new();
        let mut start = 0;
        for (i, &unit) in wide.iter().enumerate() {
            if unit == 0 {
                if i == start {
                    break;
                }
                parts.push(String::from_utf16_lossy(&wide[start..i]));
                start = i + 1;
            }
        }
        parts
    }

    #[test]
    fn mime_filter_and_extension_rules_cover_images_and_videos() {
        let png = parse_media_mime("IMAGE/PNG; charset=binary").unwrap();
        assert_eq!(png.primary_ext, "png");
        assert_eq!(png.dialog_title(), "Save Image");
        assert_eq!(decode_filter(&png.filter_wide()), vec!["PNG Image (*.png)", "*.png"]);

        let jpeg = parse_media_mime("image/jpeg").unwrap();
        assert_eq!(jpeg.primary_ext, "jpg");
        assert_eq!(decode_filter(&jpeg.filter_wide()), vec!["JPEG Image (*.jpg;*.jpeg)", "*.jpg;*.jpeg"]);

        let mov = parse_media_mime("video/quicktime; codecs=\"avc1\"").unwrap();
        assert_eq!(mov.primary_ext, "mov");
        assert_eq!(mov.dialog_title(), "Save Video");
        assert_eq!(decode_filter(&mov.filter_wide()), vec!["QuickTime Video (*.mov)", "*.mov"]);

        for rejected in ["", "application/pdf", "text/plain", "audio/mpeg", "image/svg+xml"] {
            let err = parse_media_mime(rejected).unwrap_err();
            assert_eq!(err.code, "E_ARGUMENT", "expected E_ARGUMENT for {rejected}");
        }
    }

    #[test]
    fn suggested_file_name_sanitizes_windows_hazards_and_enforces_extension() {
        let png = parse_media_mime("image/png").unwrap();
        let jpeg = parse_media_mime("image/jpeg").unwrap();
        let mp4 = parse_media_mime("video/mp4").unwrap();

        assert_eq!(suggested_file_name("dir/sub/photo.PNG", png), "photo.png");
        assert_eq!(suggested_file_name("photo.JPEG", jpeg), "photo.jpeg");
        assert_eq!(suggested_file_name("report.bin", png), "report.bin.png");
        assert_eq!(suggested_file_name("Screenshot 2026.12.28", png), "Screenshot 2026.12.28.png");
        assert_eq!(suggested_file_name("bad<>:\"|?*name. ", png), "bad_______name.png");
        assert_eq!(suggested_file_name("CON.png", png), "_CON.png");
        assert_eq!(suggested_file_name("lpt1", mp4), "_lpt1.mp4");
        assert_eq!(suggested_file_name("...", png), "image.png");
        assert_eq!(suggested_file_name("", mp4), "video.mp4");

        let long_name = format!("{}.png", "a".repeat(300));
        let clamped = suggested_file_name(&long_name, png);
        assert!(clamped.ends_with(".png"));
        assert!(clamped.encode_utf16().count() <= 200);
    }

    #[test]
    fn save_flags_include_explicit_overwrite_confirmation_and_no_chdir() {
        assert_ne!(win32::SAVE_FLAGS & win32::OFN_OVERWRITEPROMPT, 0);
        assert_ne!(win32::SAVE_FLAGS & win32::OFN_PATHMUSTEXIST, 0);
        assert_ne!(win32::SAVE_FLAGS & win32::OFN_NOCHANGEDIR, 0);
        assert_ne!(win32::SAVE_FLAGS & win32::OFN_NOREADONLYRETURN, 0);
        assert_ne!(win32::SAVE_FLAGS & win32::OFN_EXPLORER, 0);
    }

    #[test]
    fn win32_buffer_round_trips_suggested_name_and_selected_path() {
        let buf = win32::prepare_file_buffer("hello_世界.png", 64);
        assert_eq!(win32::decode_selected_path(&buf), Some(PathBuf::from("hello_世界.png")));
        assert_eq!(win32::decode_selected_path(&[0u16; 8]), None);
    }

    #[test]
    fn save_copies_file_preserves_source_and_passes_filter_metadata() {
        let dir = TestDir::new("copy");
        let src = dir.path().join("cached.png");
        let dst = dir.path().join("exported.png");
        let payload = b"\x89PNG\r\n\x1a\nfake-png-bytes";
        fs::write(&src, payload).unwrap();

        let (dialog, captured) = StubDialog::returning(Ok(Some(dst.clone())));
        let module = MediaLibraryModule::with_dialog(dialog);
        let uri = file_address(&src).unwrap();

        let saved = module
            .save(uri, "image/png".to_string(), "my:shot".to_string())
            .expect("save succeeds");
        assert!(saved);
        assert_eq!(fs::read(&dst).unwrap(), payload);
        assert_eq!(fs::read(&src).unwrap(), payload, "source must be preserved");

        let reqs = captured.lock().unwrap();
        assert_eq!(reqs.len(), 1);
        assert_eq!(reqs[0].title, "Save Image");
        assert_eq!(reqs[0].suggested_name, "my_shot.png");
        assert_eq!(reqs[0].def_ext, "png");
        assert_eq!(decode_filter(&reqs[0].filter), vec!["PNG Image (*.png)", "*.png"]);
    }

    #[test]
    fn save_returns_false_on_user_cancel_and_preserves_existing_files() {
        let dir = TestDir::new("cancel");
        let src = dir.path().join("clip.mp4");
        let existing = dir.path().join("keep.mp4");
        fs::write(&src, b"new-video").unwrap();
        fs::write(&existing, b"existing-video").unwrap();

        let (dialog, captured) = StubDialog::returning(Ok(None));
        let module = MediaLibraryModule::with_dialog(dialog);
        let uri = file_address(&src).unwrap();

        let saved = module
            .save(uri, "video/mp4".to_string(), "keep.mp4".to_string())
            .expect("cancel is not an error");
        assert!(!saved);
        assert_eq!(captured.lock().unwrap().len(), 1);
        assert_eq!(fs::read(&src).unwrap(), b"new-video");
        assert_eq!(fs::read(&existing).unwrap(), b"existing-video");
    }

    #[test]
    fn save_overwrites_existing_file_atomically_when_confirmed() {
        let dir = TestDir::new("overwrite");
        let src = dir.path().join("new.webp");
        let dst = dir.path().join("target.webp");
        fs::write(&src, b"replacement-webp").unwrap();
        fs::write(&dst, b"old-webp").unwrap();

        let (dialog, _) = StubDialog::returning(Ok(Some(dst.clone())));
        let module = MediaLibraryModule::with_dialog(dialog);

        let saved = module
            .save(file_address(&src).unwrap(), "image/webp".to_string(), "target.webp".to_string())
            .expect("overwrite succeeds");
        assert!(saved);
        assert_eq!(fs::read(&dst).unwrap(), b"replacement-webp");
        assert_eq!(fs::read(&src).unwrap(), b"replacement-webp");

        // No leftover staging files remain in the directory.
        let leftover: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with(".bake-save-"))
            .collect();
        assert!(leftover.is_empty(), "leftover staging files: {leftover:?}");
    }

    #[test]
    fn failed_copy_does_not_clobber_existing_destination_or_leave_temp_files() {
        let dir = TestDir::new("no-clobber");
        let src = dir.path().join("source.png");
        let dst = dir.path().join("precious.png");
        fs::write(&src, b"new-data").unwrap();
        fs::write(&dst, b"original-precious-data").unwrap();

        let (dialog, _) = StubDialog::returning(Ok(Some(dst.clone())));
        let module = MediaLibraryModule::with_dialog(dialog);

        let err = module
            .save_with_copier(
                file_address(&src).unwrap(),
                "image/png".to_string(),
                "precious.png".to_string(),
                |_src, staging| {
                    // Simulate a partial write followed by an I/O failure (e.g., disk full).
                    fs::write(staging, b"partial-corrupt")?;
                    Err(io::Error::other("simulated disk full"))
                },
            )
            .unwrap_err();
        assert_eq!(err.code, "E_FAILED");
        assert_eq!(
            fs::read(&dst).unwrap(),
            b"original-precious-data",
            "existing destination file must not be clobbered"
        );
        assert_eq!(fs::read(&src).unwrap(), b"new-data", "source must remain intact");

        let leftover: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with(".bake-save-"))
            .collect();
        assert!(leftover.is_empty(), "staging file must be cleaned up on failure");
    }

    #[test]
    fn saving_onto_the_disposable_source_is_rejected_without_truncation() {
        let dir = TestDir::new("same-path");
        let src = dir.path().join("same.jpg");
        fs::write(&src, b"keep-me-intact").unwrap();

        let (dialog, _) = StubDialog::returning(Ok(Some(src.clone())));
        let module = MediaLibraryModule::with_dialog(dialog);

        let error = module
            .save(file_address(&src).unwrap(), "image/jpeg".to_string(), "same.jpg".to_string())
            .unwrap_err();
        assert_eq!(error.code, "E_FAILED");
        assert_eq!(fs::read(&src).unwrap(), b"keep-me-intact");

        // NTFS case-insensitive alias of the same file must also avoid self-clobber.
        let alias = dir.path().join("SAME.JPG");
        let (dialog, _) = StubDialog::returning(Ok(Some(alias)));
        let module = MediaLibraryModule::with_dialog(dialog);
        let error = module
            .save(file_address(&src).unwrap(), "image/jpeg".to_string(), "SAME.JPG".to_string())
            .unwrap_err();
        assert_eq!(error.code, "E_FAILED");
        assert_eq!(fs::read(&src).unwrap(), b"keep-me-intact");
    }

    #[test]
    fn empty_media_does_not_open_a_dialog() {
        let dir = TestDir::new("empty");
        let src = dir.path().join("empty.jpg");
        fs::write(&src, b"").unwrap();
        let (dialog, calls) = StubDialog::returning(Ok(None));
        let module = MediaLibraryModule::with_dialog(dialog);
        let error = module.save(file_address(&src).unwrap(), "image/jpeg".into(), "file.jpg".into()).unwrap_err();
        assert_eq!(error.code, "E_ARGUMENT");
        assert!(calls.lock().unwrap().is_empty());
    }

    #[test]
    fn decodes_percent_encoded_file_uri_with_spaces_and_hash() {
        let dir = TestDir::new("encoded-uri");
        let src = dir.path().join("shot #1 (final).png");
        let dst = dir.path().join("saved.png");
        fs::write(&src, b"encoded-png").unwrap();

        let uri = file_address(&src).unwrap();
        assert!(uri.contains("%20") && uri.contains("%23"), "expected encoded URI, got {uri}");

        let (dialog, _) = StubDialog::returning(Ok(Some(dst.clone())));
        let module = MediaLibraryModule::with_dialog(dialog);
        assert!(module.save(uri, "image/png".to_string(), "shot #1.png".to_string()).unwrap());
        assert_eq!(fs::read(&dst).unwrap(), b"encoded-png");
        assert_eq!(fs::read(&src).unwrap(), b"encoded-png");
    }

    #[test]
    fn read_only_destination_fails_without_clobbering_or_leaking_staging_file() {
        let dir = TestDir::new("readonly");
        let src = dir.path().join("new.png");
        let dst = dir.path().join("locked.png");
        fs::write(&src, b"new-bytes").unwrap();
        fs::write(&dst, b"protected-bytes").unwrap();

        let mut perms = fs::metadata(&dst).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&dst, perms).unwrap();

        let (dialog, _) = StubDialog::returning(Ok(Some(dst.clone())));
        let module = MediaLibraryModule::with_dialog(dialog);
        let res = module.save(file_address(&src).unwrap(), "image/png".to_string(), "locked.png".to_string());

        // Restore writability before assertions so TestDir cleanup always removes the file.
        let mut restore = fs::metadata(&dst).unwrap().permissions();
        restore.set_readonly(false);
        let _ = fs::set_permissions(&dst, restore);

        let err = res.unwrap_err();
        assert_eq!(err.code, "E_FAILED");
        assert_eq!(fs::read(&dst).unwrap(), b"protected-bytes");
        assert_eq!(fs::read(&src).unwrap(), b"new-bytes");
        let leftover: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with(".bake-save-"))
            .collect();
        assert!(leftover.is_empty(), "leftover staging files: {leftover:?}");
    }

    #[test]
    fn rejects_invalid_inputs_before_opening_dialog() {
        let dir = TestDir::new("invalid");
        let existing = dir.path().join("ok.png");
        fs::write(&existing, b"png").unwrap();

        // Unsupported MIME type rejects before dialog.
        let (dialog, captured) = StubDialog::returning(Ok(None));
        let module = MediaLibraryModule::with_dialog(dialog);
        let err = module
            .save(file_address(&existing).unwrap(), "application/pdf".to_string(), "a.pdf".to_string())
            .unwrap_err();
        assert_eq!(err.code, "E_ARGUMENT");
        assert!(captured.lock().unwrap().is_empty());

        // Remote URI rejects before dialog.
        let (dialog, captured) = StubDialog::returning(Ok(None));
        let module = MediaLibraryModule::with_dialog(dialog);
        let err = module
            .save("https://example.com/a.png".to_string(), "image/png".to_string(), "a.png".to_string())
            .unwrap_err();
        assert_eq!(err.code, "E_ARGUMENT");
        assert!(captured.lock().unwrap().is_empty());

        // Missing file rejects with E_NOT_FOUND before dialog.
        let missing = dir.path().join("missing.png");
        let (dialog, captured) = StubDialog::returning(Ok(None));
        let module = MediaLibraryModule::with_dialog(dialog);
        let err = module
            .save(file_address(&missing).unwrap(), "image/png".to_string(), "missing.png".to_string())
            .unwrap_err();
        assert_eq!(err.code, "E_NOT_FOUND");
        assert!(captured.lock().unwrap().is_empty());

        // Directory source rejects with E_ARGUMENT before dialog.
        let (dialog, captured) = StubDialog::returning(Ok(None));
        let module = MediaLibraryModule::with_dialog(dialog);
        let err = module
            .save(file_address(dir.path()).unwrap(), "image/png".to_string(), "dir.png".to_string())
            .unwrap_err();
        assert_eq!(err.code, "E_ARGUMENT");
        assert!(captured.lock().unwrap().is_empty());
    }

    #[test]
    fn propagates_dialog_error_and_rejects_directory_destination() {
        let dir = TestDir::new("errors");
        let src = dir.path().join("pic.png");
        fs::write(&src, b"png").unwrap();

        let (dialog, _) = StubDialog::returning(Err(ModuleError::new("E_FAILED", "dialog error")));
        let module = MediaLibraryModule::with_dialog(dialog);
        let err = module
            .save(file_address(&src).unwrap(), "image/png".to_string(), "pic.png".to_string())
            .unwrap_err();
        assert_eq!(err.code, "E_FAILED");

        let (dialog, _) = StubDialog::returning(Ok(Some(dir.path().to_path_buf())));
        let module = MediaLibraryModule::with_dialog(dialog);
        let err = module
            .save(file_address(&src).unwrap(), "image/png".to_string(), "pic.png".to_string())
            .unwrap_err();
        assert_eq!(err.code, "E_FAILED");
        assert_eq!(fs::read(&src).unwrap(), b"png");
    }
}
