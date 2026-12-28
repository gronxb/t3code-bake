// bake:desktop-surface-v1
// VideoPlayer on Windows: WinRT MediaPlayer progressive playback + Media Foundation
// IMFSourceReader display-oriented poster thumbnails (no MediaPlayer or audio session for
// thumbnails). Spec: VideoPlayer.native.ts next to this file.
use crate::video_player_spec::*;
use bake_runtime::app_directories::AppDirectories;
use bake_runtime::file_address::{file_address, file_path, is_file_address};
use bake_runtime::modules::{ModuleError, Subscription};
use std::collections::HashMap;
use std::ffi::{c_char, c_void};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::mem::ManuallyDrop;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::thread::{self, JoinHandle, ThreadId};
use std::time::{Duration, Instant};
use windows::{
    Foundation::{PropertyType, PropertyValue, TimeSpan, TypedEventHandler, Uri},
    Graphics::{
        DirectX::Direct3D11::IDirect3DSurface,
        Imaging::{
            BitmapAlphaMode, BitmapEncoder, BitmapPixelFormat, BitmapPropertySet, BitmapTypedValue,
        },
    },
    Media::{
        Core::MediaSource,
        Playback::{
            MediaPlaybackSession, MediaPlaybackState, MediaPlayer, MediaPlayerFailedEventArgs,
        },
    },
    Storage::Streams::{DataReader, InMemoryRandomAccessStream},
    Win32::{
        Foundation::HMODULE,
        Graphics::{
            Direct3D::{
                D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP, D3D_FEATURE_LEVEL_10_0,
                D3D_FEATURE_LEVEL_11_0,
            },
            Direct3D11::{
                D3D11_BIND_RENDER_TARGET, D3D11_BIND_SHADER_RESOURCE, D3D11_CPU_ACCESS_READ,
                D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAP_READ, D3D11_MAPPED_SUBRESOURCE,
                D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_DEFAULT, D3D11_USAGE_STAGING,
                D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Multithread,
                ID3D11Texture2D,
            },
            Dxgi::{
                Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC},
                IDXGIAdapter, IDXGISurface,
            },
        },
        Media::MediaFoundation::{
            IMF2DBuffer, IMFAttributes, IMFMediaBuffer, IMFSample, IMFSourceReader,
            MF_MT_DEFAULT_STRIDE, MF_MT_FRAME_SIZE, MF_MT_MAJOR_TYPE, MF_MT_SUBTYPE,
            MF_MT_VIDEO_ROTATION, MF_SOURCE_READER_ALL_STREAMS,
            MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, MF_SOURCE_READER_FIRST_VIDEO_STREAM,
            MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED, MF_SOURCE_READERF_ENDOFSTREAM,
            MF_SOURCE_READERF_ERROR, MF_SOURCE_READERF_STREAMTICK, MF_VERSION, MFCreateAttributes,
            MFCreateMediaType, MFCreateSourceReaderFromURL, MFMediaType_Video, MFSTARTUP_FULL,
            MFShutdown, MFStartup, MFVideoFormat_RGB32,
        },
        System::{
            Com::StructuredStorage::{
                PROPVARIANT, PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0,
            },
            Variant::VT_I8,
            WinRT::{
                Direct3D11::CreateDirect3D11SurfaceFromDXGISurface, RO_INIT_MULTITHREADED,
                RoInitialize,
            },
        },
    },
    core::{GUID, HSTRING, Interface, PCWSTR, Result as WinResult},
};

const UNITS_PER_SEC: f64 = 10_000_000.0;
const LOAD_TIMEOUT: Duration = Duration::from_secs(30);
const PROGRESS_INTERVAL: Duration = Duration::from_millis(250);
const MAX_URI_LEN: usize = 8_192;
const MIN_THUMBNAIL_EDGE: i64 = 16;
const MAX_THUMBNAIL_EDGE: i64 = 2048;
const MAX_THUMBNAIL_READ_ATTEMPTS: usize = 64;
const MAX_THUMBNAIL_FRAME_PIXELS: u64 = 32_000_000;
const THUMBNAIL_JPEG_QUALITY: f32 = 0.84;
const MAX_SEEK_SECONDS: f64 = 1_000_000_000.0;
const MAX_FRAME_EDGE: u32 = 4096;
/// 4K UHD pixel cap (3840 * 2160 = 8,294,400 px; ~33.2 MiB BGRA8 max per retained frame).
const MAX_FRAME_PIXELS: u64 = 8_294_400;
const MAX_SURFACE_READ_PIXELS: u64 = 32_000_000;
const MAX_SURFACE_PAYLOAD_BYTES: usize = 65_536;
const SURFACE_FLAG_SCHEDULE_VSYNC: u32 = 1 << 0;
const SURFACE_FLAG_CLEAR: u32 = 1 << 1;
const INITIAL_FRAME_WINDOW: Duration = Duration::from_secs(1);
const SEEK_FRAME_WINDOW: Duration = Duration::from_secs(2);

static NEXT_PLAYER_ID: AtomicI64 = AtomicI64::new(1);
static NEXT_LISTENER_ID: AtomicU64 = AtomicU64::new(1);
static NEXT_CONSUMER_ID: AtomicU64 = AtomicU64::new(1);
static NEXT_TEMP_NONCE: AtomicU64 = AtomicU64::new(1);

type EventListener = Arc<dyn Fn(VideoPlayerEvent) + Send + Sync>;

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

// --- Pure URI, app-root, geometry, pixel, and cache-key helpers ---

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

#[derive(Clone, Debug, PartialEq, Eq)]
enum ValidatedVideoSource {
    Http(String),
    LocalFile {
        /// Canonical `file:///` URI for reporting and WinRT `Uri`.
        uri: String,
        /// Canonical local path (verbatim `\\?\` stripped when safe) for Media Foundation.
        path: PathBuf,
    },
}

impl ValidatedVideoSource {
    fn winrt_uri(&self) -> &str {
        match self {
            Self::Http(u) => u,
            Self::LocalFile { uri, .. } => uri,
        }
    }

    fn mf_url(&self) -> String {
        match self {
            Self::Http(u) => u.clone(),
            Self::LocalFile { path, .. } => strip_verbatim_prefix(path),
        }
    }
}

fn strip_verbatim_prefix(path: &Path) -> String {
    let raw = path.to_string_lossy();
    if let Some(rest) = raw.strip_prefix(r"\\?\") {
        if rest.as_bytes().get(1) == Some(&b':') {
            return rest.to_owned();
        }
    }
    raw.into_owned()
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

fn path_within_root(canonical_file: &Path, root: &Path) -> bool {
    let Ok(canonical_root) = fs::canonicalize(root) else {
        return false;
    };
    canonical_file != canonical_root && canonical_file.starts_with(&canonical_root)
}

fn validate_http_uri(trimmed: &str) -> Result<String, ModuleError> {
    if trimmed.len() > MAX_URI_LEN {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            "Video URI exceeds maximum length.",
        ));
    }
    if trimmed.bytes().any(|b| b <= 0x20 || b == 0x7f) {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            "Video URI contains whitespace or control characters.",
        ));
    }
    let after_scheme = if let Some(rest) = trimmed
        .get(..8)
        .filter(|s| s.eq_ignore_ascii_case("https://"))
    {
        let _ = rest;
        &trimmed[8..]
    } else if let Some(rest) = trimmed
        .get(..7)
        .filter(|s| s.eq_ignore_ascii_case("http://"))
    {
        let _ = rest;
        &trimmed[7..]
    } else {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            "Unsupported video URI scheme.",
        ));
    };
    let authority_end = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    let authority = &after_scheme[..authority_end];
    if authority.is_empty() {
        return Err(ModuleError::new("E_ARGUMENT", "Video URI is missing host."));
    }
    if authority.contains('@') {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            "Video URI must not contain embedded credentials.",
        ));
    }
    let host = if let Some(rest) = authority.strip_prefix('[') {
        let Some(end) = rest.find(']') else {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "Video URI has malformed IPv6 host.",
            ));
        };
        let trailing = &rest[end + 1..];
        if !trailing.is_empty() {
            let Some(port) = trailing.strip_prefix(':') else {
                return Err(ModuleError::new(
                    "E_ARGUMENT",
                    "Video URI has malformed authority.",
                ));
            };
            if port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit()) {
                return Err(ModuleError::new(
                    "E_ARGUMENT",
                    "Video URI has invalid port.",
                ));
            }
        }
        &rest[..end]
    } else if let Some((h, port)) = authority.rsplit_once(':') {
        if port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit()) {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "Video URI has invalid port.",
            ));
        }
        h
    } else {
        authority
    };
    if host.is_empty() {
        return Err(ModuleError::new("E_ARGUMENT", "Video URI is missing host."));
    }
    Ok(trimmed.to_owned())
}

fn validate_video_source(raw: &str, roots: &AppRoots) -> Result<ValidatedVideoSource, ModuleError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(ModuleError::new("E_ARGUMENT", "Video URI is empty."));
    }
    if trimmed.len() > MAX_URI_LEN {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            "Video URI exceeds maximum length.",
        ));
    }
    if is_file_address(trimmed) {
        if trimmed.ends_with('/') || trimmed.ends_with('\\') {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "Video file URI must name a file.",
            ));
        }
        let decoded = file_path(trimmed).map_err(|why| {
            ModuleError::new("E_ARGUMENT", format!("Invalid video file URI: {why}"))
        })?;
        let candidate = normalize_lexical(Path::new(&*decoded));
        let canonical = fs::canonicalize(&candidate).map_err(|e| {
            ModuleError::new(
                "E_NOT_FOUND",
                format!("Video file is not accessible ({e})."),
            )
        })?;
        let meta = fs::metadata(&canonical).map_err(|e| {
            ModuleError::new(
                "E_NOT_FOUND",
                format!("Video file cannot be inspected ({e})."),
            )
        })?;
        if !meta.is_file() {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "Video file URI must name a regular file.",
            ));
        }
        if !roots
            .allowed_roots()
            .iter()
            .any(|root| path_within_root(&canonical, root))
        {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "Video file URI must stay inside the app directories.",
            ));
        }
        let clean_path = PathBuf::from(strip_verbatim_prefix(&canonical));
        let normalized_uri = file_address(&clean_path).map_err(|why| {
            ModuleError::new("E_ARGUMENT", format!("Invalid video file path: {why}"))
        })?;
        return Ok(ValidatedVideoSource::LocalFile {
            uri: normalized_uri,
            path: clean_path,
        });
    }
    let http_uri = validate_http_uri(trimmed)?;
    Ok(ValidatedVideoSource::Http(http_uri))
}

fn clamp_position(seconds: f64, duration: f64) -> f64 {
    let time = if seconds.is_finite() {
        seconds.clamp(0.0, MAX_SEEK_SECONDS)
    } else {
        0.0
    };
    if duration.is_finite() && duration > 0.0 {
        time.min(duration)
    } else {
        time
    }
}

fn timespan_to_secs(duration_100ns: i64) -> f64 {
    if duration_100ns <= 0 || duration_100ns == i64::MAX {
        0.0
    } else {
        duration_100ns as f64 / UNITS_PER_SEC
    }
}

fn secs_to_timespan(seconds: f64) -> TimeSpan {
    let clamped = if seconds.is_finite() {
        seconds.clamp(0.0, MAX_SEEK_SECONDS)
    } else {
        0.0
    };
    TimeSpan {
        Duration: (clamped * UNITS_PER_SEC).round() as i64,
    }
}

fn clamp_thumbnail_edge(requested: i64) -> u32 {
    requested.clamp(MIN_THUMBNAIL_EDGE, MAX_THUMBNAIL_EDGE) as u32
}

fn fit_thumbnail_bounds(width: u32, height: u32, max_edge: u32) -> (u32, u32) {
    if width == 0 || height == 0 || max_edge == 0 {
        return (width, height);
    }
    let longest = width.max(height);
    if longest <= max_edge {
        return (width, height);
    }
    let scale = max_edge as f64 / longest as f64;
    let out_w = ((width as f64 * scale).round() as u32).clamp(1, max_edge);
    let out_h = ((height as f64 * scale).round() as u32).clamp(1, max_edge);
    (out_w, out_h)
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct RgbaFrame {
    width: u32,
    height: u32,
    /// Top-down row-major opaque RGBA8 pixels, length `width * height * 4`.
    pixels: Vec<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum VideoRotation {
    Deg0,
    Deg90,
    Deg180,
    Deg270,
}

impl VideoRotation {
    fn from_mf_u32(raw: u32) -> Self {
        match raw % 360 {
            90 => Self::Deg90,
            180 => Self::Deg180,
            270 => Self::Deg270,
            _ => Self::Deg0,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct DecodedFrame {
    frame: RgbaFrame,
    rotation: VideoRotation,
}

/// Converts a raw BGRA/RGB32 buffer with signed row stride into a top-down opaque RGBA8 frame.
/// `scanline0` must point to the first top-most row when `from_top_row` is true (e.g. `Lock2D`),
/// or to the start of the contiguous buffer when `from_top_row` is false (`IMFMediaBuffer::Lock`).
unsafe fn copy_rgb32_to_rgba(
    base: *const u8,
    width: u32,
    height: u32,
    stride: i32,
    from_top_row: bool,
    buffer_len: Option<usize>,
) -> Result<RgbaFrame, ModuleError> {
    if width == 0 || height == 0 {
        return Err(ModuleError::new(
            "E_FAILED",
            "Decoded video frame has zero dimensions.",
        ));
    }
    if u64::from(width) * u64::from(height) > MAX_THUMBNAIL_FRAME_PIXELS {
        return Err(ModuleError::new(
            "E_FAILED",
            "Decoded video frame exceeds maximum dimensions.",
        ));
    }
    let abs_stride = usize::try_from(stride.unsigned_abs()).unwrap_or(0);
    let row_bytes = (width as usize)
        .checked_mul(4)
        .ok_or_else(|| ModuleError::new("E_FAILED", "Video frame row overflow."))?;
    if abs_stride < row_bytes {
        return Err(ModuleError::new(
            "E_FAILED",
            "Video frame stride smaller than row width.",
        ));
    }
    if let Some(len) = buffer_len {
        let needed = abs_stride
            .checked_mul(height as usize)
            .ok_or_else(|| ModuleError::new("E_FAILED", "Video frame size overflow."))?;
        if len < needed {
            return Err(ModuleError::new(
                "E_FAILED",
                "Video frame buffer truncated.",
            ));
        }
    }
    let total = row_bytes
        .checked_mul(height as usize)
        .ok_or_else(|| ModuleError::new("E_FAILED", "Video frame allocation overflow."))?;
    let mut rgba = vec![0u8; total];
    for y in 0..height as usize {
        let src_row = if from_top_row {
            let offset = (y as isize) * (stride as isize);
            unsafe { std::slice::from_raw_parts(base.offset(offset), row_bytes) }
        } else if stride < 0 {
            let inverted = (height as usize - 1 - y) * abs_stride;
            unsafe { std::slice::from_raw_parts(base.add(inverted), row_bytes) }
        } else {
            let offset = y * abs_stride;
            unsafe { std::slice::from_raw_parts(base.add(offset), row_bytes) }
        };
        let dst_row = &mut rgba[y * row_bytes..(y + 1) * row_bytes];
        for (src_px, dst_px) in src_row.chunks_exact(4).zip(dst_row.chunks_exact_mut(4)) {
            dst_px[0] = src_px[2]; // R
            dst_px[1] = src_px[1]; // G
            dst_px[2] = src_px[0]; // B
            dst_px[3] = 255; // Opaque alpha (RGB32 padding byte is undefined/0)
        }
    }
    Ok(RgbaFrame {
        width,
        height,
        pixels: rgba,
    })
}

fn rotate_rgba_clockwise(src: RgbaFrame, rotation: VideoRotation) -> RgbaFrame {
    let sw = src.width as usize;
    let sh = src.height as usize;
    match rotation {
        VideoRotation::Deg0 => src,
        VideoRotation::Deg90 => {
            let (dw, dh) = (sh, sw);
            let mut pixels = vec![0u8; dw * dh * 4];
            for y in 0..sh {
                for x in 0..sw {
                    let s = (y * sw + x) * 4;
                    let d = (x * dw + (sh - 1 - y)) * 4;
                    pixels[d..d + 4].copy_from_slice(&src.pixels[s..s + 4]);
                }
            }
            RgbaFrame {
                width: dw as u32,
                height: dh as u32,
                pixels,
            }
        }
        VideoRotation::Deg180 => {
            let mut pixels = vec![0u8; sw * sh * 4];
            for y in 0..sh {
                for x in 0..sw {
                    let s = (y * sw + x) * 4;
                    let d = ((sh - 1 - y) * sw + (sw - 1 - x)) * 4;
                    pixels[d..d + 4].copy_from_slice(&src.pixels[s..s + 4]);
                }
            }
            RgbaFrame {
                width: src.width,
                height: src.height,
                pixels,
            }
        }
        VideoRotation::Deg270 => {
            let (dw, dh) = (sh, sw);
            let mut pixels = vec![0u8; dw * dh * 4];
            for y in 0..sh {
                for x in 0..sw {
                    let s = (y * sw + x) * 4;
                    let d = ((sw - 1 - x) * dw + y) * 4;
                    pixels[d..d + 4].copy_from_slice(&src.pixels[s..s + 4]);
                }
            }
            RgbaFrame {
                width: dw as u32,
                height: dh as u32,
                pixels,
            }
        }
    }
}

fn downscale_rgba(src: RgbaFrame, dst_w: u32, dst_h: u32) -> RgbaFrame {
    if src.width == dst_w && src.height == dst_h {
        return src;
    }
    let sw = src.width as usize;
    let sh = src.height as usize;
    let dw = dst_w as usize;
    let dh = dst_h as usize;
    let mut pixels = vec![0u8; dw * dh * 4];
    let scale_x = src.width as f64 / dst_w as f64;
    let scale_y = src.height as f64 / dst_h as f64;
    let use_box = scale_x >= 2.0 || scale_y >= 2.0;

    for dy in 0..dh {
        for dx in 0..dw {
            let out = if use_box {
                let x0 = (dx as f64 * scale_x).floor() as usize;
                let x1 = (((dx + 1) as f64 * scale_x).ceil() as usize)
                    .min(sw)
                    .max(x0 + 1);
                let y0 = (dy as f64 * scale_y).floor() as usize;
                let y1 = (((dy + 1) as f64 * scale_y).ceil() as usize)
                    .min(sh)
                    .max(y0 + 1);
                let (mut r, mut g, mut b, mut count) = (0u64, 0u64, 0u64, 0u64);
                for sy in y0..y1 {
                    let row = sy * sw;
                    for sx in x0..x1 {
                        let off = (row + sx) * 4;
                        r += u64::from(src.pixels[off]);
                        g += u64::from(src.pixels[off + 1]);
                        b += u64::from(src.pixels[off + 2]);
                        count += 1;
                    }
                }
                let denom = count.max(1);
                [
                    ((r + denom / 2) / denom) as u8,
                    ((g + denom / 2) / denom) as u8,
                    ((b + denom / 2) / denom) as u8,
                    255,
                ]
            } else {
                let sx = ((dx as f64 + 0.5) * scale_x - 0.5).clamp(0.0, (sw - 1) as f64);
                let sy = ((dy as f64 + 0.5) * scale_y - 0.5).clamp(0.0, (sh - 1) as f64);
                let x0 = sx.floor() as usize;
                let y0 = sy.floor() as usize;
                let x1 = (x0 + 1).min(sw - 1);
                let y1 = (y0 + 1).min(sh - 1);
                let fx = sx - x0 as f64;
                let fy = sy - y0 as f64;
                let samples = [
                    ((y0 * sw + x0) * 4, (1.0 - fx) * (1.0 - fy)),
                    ((y0 * sw + x1) * 4, fx * (1.0 - fy)),
                    ((y1 * sw + x0) * 4, (1.0 - fx) * fy),
                    ((y1 * sw + x1) * 4, fx * fy),
                ];
                let (mut r, mut g, mut b) = (0.0, 0.0, 0.0);
                for (off, w) in samples {
                    r += src.pixels[off] as f64 * w;
                    g += src.pixels[off + 1] as f64 * w;
                    b += src.pixels[off + 2] as f64 * w;
                }
                [
                    r.round().clamp(0.0, 255.0) as u8,
                    g.round().clamp(0.0, 255.0) as u8,
                    b.round().clamp(0.0, 255.0) as u8,
                    255,
                ]
            };
            let dst = (dy * dw + dx) * 4;
            pixels[dst..dst + 4].copy_from_slice(&out);
        }
    }
    RgbaFrame {
        width: dst_w,
        height: dst_h,
        pixels,
    }
}

/// Deterministic 128-bit FNV-1a hex key for thumbnail cache filenames (no extra crates).
fn thumbnail_cache_key(uri: &str, time_100ns: i64, max_edge: u32) -> String {
    const OFFSET_BASIS: u128 = 0x6c62272e07bb0142_62b821756295c58d;
    const PRIME: u128 = 0x0000000001000000_000000000000013b;
    let mut hash = OFFSET_BASIS;
    let mut feed = |bytes: &[u8]| {
        for &b in bytes {
            hash ^= u128::from(b);
            hash = hash.wrapping_mul(PRIME);
        }
    };
    feed(uri.as_bytes());
    feed(&[0xff]);
    feed(&time_100ns.to_le_bytes());
    feed(&max_edge.to_le_bytes());
    format!("video-{hash:032x}.jpg")
}

fn write_bytes_atomically(dest: &Path, bytes: &[u8]) -> Result<(), ModuleError> {
    let parent = dest
        .parent()
        .ok_or_else(|| ModuleError::new("E_FAILED", "Thumbnail path has no parent directory."))?;
    fs::create_dir_all(parent).map_err(|e| {
        ModuleError::new(
            "E_FAILED",
            format!("VideoPlayer.thumbnail: cannot create cache directory ({e})."),
        )
    })?;
    let nonce = NEXT_TEMP_NONCE.fetch_add(1, Ordering::Relaxed);
    let temp = parent.join(format!(
        "{}.tmp-{}-{nonce}",
        dest.file_name().and_then(|n| n.to_str()).unwrap_or("thumb"),
        std::process::id()
    ));
    let write_res = (|| -> std::io::Result<()> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        file.write_all(bytes)?;
        file.flush()?;
        Ok(())
    })();
    if let Err(e) = write_res {
        let _ = fs::remove_file(&temp);
        return Err(ModuleError::new(
            "E_FAILED",
            format!("VideoPlayer.thumbnail: cannot write thumbnail ({e})."),
        ));
    }
    if let Err(rename_err) = fs::rename(&temp, dest) {
        // On Windows `fs::rename` fails if destination already exists; replace atomically-ish by
        // removing existing cache entry then renaming.
        let _ = fs::remove_file(dest);
        if let Err(retry_err) = fs::rename(&temp, dest) {
            let _ = fs::remove_file(&temp);
            return Err(ModuleError::new(
                "E_FAILED",
                format!(
                    "VideoPlayer.thumbnail: cannot finalize thumbnail ({rename_err}; retry: {retry_err})."
                ),
            ));
        }
    }
    Ok(())
}

// --- Playback options & event constructors ---

#[derive(Clone, Copy, Debug, PartialEq)]
struct PlaybackSettings {
    muted: bool,
    looping: bool,
    volume: f64,
    playback_rate: f64,
    preserves_pitch: bool,
}

impl Default for PlaybackSettings {
    fn default() -> Self {
        Self {
            muted: false,
            looping: false,
            volume: 1.0,
            playback_rate: 1.0,
            preserves_pitch: true,
        }
    }
}

impl PlaybackSettings {
    fn apply(&mut self, options: &VideoPlaybackOptions) {
        if let Some(muted) = options.muted {
            self.muted = muted;
        }
        if let Some(looping) = options.looping {
            self.looping = looping;
        }
        if let Some(volume) = options.volume {
            if volume.is_finite() {
                self.volume = volume.clamp(0.0, 1.0);
            }
        }
        if let Some(rate) = options.playbackRate {
            if rate.is_finite() && rate > 0.0 {
                self.playback_rate = rate.clamp(0.25, 4.0);
            }
        }
        if let Some(preserves_pitch) = options.preservesPitch {
            self.preserves_pitch = preserves_pitch;
        }
    }
}

fn event_base(player_id: i64, kind: VideoPlayerEventKind) -> VideoPlayerEvent {
    VideoPlayerEvent {
        playerId: player_id,
        kind,
        status: None,
        active: None,
        uri: None,
        currentTime: None,
        duration: None,
        width: None,
        height: None,
    }
}

fn status_event(player_id: i64, status: &str) -> VideoPlayerEvent {
    let mut ev = event_base(player_id, VideoPlayerEventKind::Status);
    ev.status = Some(status.to_owned());
    ev
}

fn flag_event(player_id: i64, kind: VideoPlayerEventKind, active: bool) -> VideoPlayerEvent {
    let mut ev = event_base(player_id, kind);
    ev.active = Some(active);
    ev
}

fn source_event(player_id: i64, uri: Option<String>) -> VideoPlayerEvent {
    let mut ev = event_base(player_id, VideoPlayerEventKind::Source);
    ev.uri = uri;
    ev.currentTime = Some(0.0);
    ev.duration = Some(0.0);
    ev
}

fn progress_event(player_id: i64, current_time: f64, duration: f64) -> VideoPlayerEvent {
    let mut ev = event_base(player_id, VideoPlayerEventKind::Progress);
    ev.currentTime = Some(current_time);
    ev.duration = Some(duration);
    ev
}

fn size_event(player_id: i64, width: u32, height: u32) -> VideoPlayerEvent {
    let mut ev = event_base(player_id, VideoPlayerEventKind::Size);
    ev.width = Some(i64::from(width));
    ev.height = Some(i64::from(height));
    ev
}

// --- Frame delivery storage, bounds, and process-local weak active-player lookup ---

/// One tightly packed BGRA8 video frame retained for a host surface consumer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct VideoFrameBuffer {
    pub width: u32,
    pub height: u32,
    /// Top-down row-major BGRA8 pixels (`width * height * 4` bytes).
    pub bgra: Vec<u8>,
    /// Strictly monotonic per-player sequence counter (starts at 1; never 0).
    pub sequence: u64,
}

pub(crate) type FrameReadyCallback = Arc<dyn Fn(i64, u64) + Send + Sync>;

/// Clamps natural video dimensions into the strict frame delivery budget while preserving aspect
/// ratio. Returns `None` when either dimension is zero.
fn bounded_frame_size(width: u32, height: u32) -> Option<(u32, u32)> {
    if width == 0 || height == 0 {
        return None;
    }
    let pixels = u64::from(width) * u64::from(height);
    if width <= MAX_FRAME_EDGE && height <= MAX_FRAME_EDGE && pixels <= MAX_FRAME_PIXELS {
        return Some((width, height));
    }
    let edge_scale = (MAX_FRAME_EDGE as f64 / width.max(height) as f64).min(1.0);
    let area_scale = (MAX_FRAME_PIXELS as f64 / pixels as f64).sqrt().min(1.0);
    let scale = edge_scale.min(area_scale);
    let out_w = ((width as f64 * scale).floor() as u32).clamp(1, MAX_FRAME_EDGE);
    let out_h = ((height as f64 * scale).floor() as u32).clamp(1, MAX_FRAME_EDGE);
    if u64::from(out_w) * u64::from(out_h) > MAX_FRAME_PIXELS {
        let adjusted_h =
            (MAX_FRAME_PIXELS / u64::from(out_w)).clamp(1, u64::from(MAX_FRAME_EDGE)) as u32;
        return Some((out_w, adjusted_h));
    }
    Some((out_w, out_h))
}

/// Copies a mapped D3D11 staging BGRA8 texture (`RowPitch` bytes per row) into a tightly packed
/// `width * height * 4` BGRA8 buffer while enforcing strict size bounds.
unsafe fn copy_mapped_bgra(
    src: *const u8,
    width: u32,
    height: u32,
    row_pitch: u32,
) -> Result<Vec<u8>, String> {
    if src.is_null() {
        return Err("Mapped video frame pointer is null.".to_owned());
    }
    if width == 0 || height == 0 || width > MAX_FRAME_EDGE || height > MAX_FRAME_EDGE {
        return Err(format!(
            "Video frame dimensions out of bounds: {width}x{height}."
        ));
    }
    if u64::from(width) * u64::from(height) > MAX_FRAME_PIXELS {
        return Err(format!(
            "Video frame pixel count exceeds limit: {width}x{height}."
        ));
    }
    let row_bytes = (width as usize)
        .checked_mul(4)
        .ok_or_else(|| "Video frame row byte count overflow.".to_owned())?;
    let pitch = row_pitch as usize;
    if pitch < row_bytes {
        return Err(format!(
            "Video frame row pitch ({pitch}) smaller than row width ({row_bytes})."
        ));
    }
    let total = row_bytes
        .checked_mul(height as usize)
        .ok_or_else(|| "Video frame byte count overflow.".to_owned())?;
    let mut bgra = vec![0u8; total];
    for y in 0..height as usize {
        let src_row = unsafe { std::slice::from_raw_parts(src.add(y * pitch), row_bytes) };
        let dst_row = &mut bgra[y * row_bytes..(y + 1) * row_bytes];
        dst_row.copy_from_slice(src_row);
        for px in dst_row.chunks_exact_mut(4) {
            px[3] = 255;
        }
    }
    Ok(bgra)
}

struct FrameSlotState {
    retired: bool,
    has_source: bool,
    loading: bool,
    playing_or_requested: bool,
    seeking_until: Option<Instant>,
    initial_frame_until: Option<Instant>,
    latest: Option<Arc<VideoFrameBuffer>>,
    next_seq: u64,
    consumers: HashMap<u64, Option<FrameReadyCallback>>,
}

impl FrameSlotState {
    fn expecting_frames(&mut self, now: Instant) -> bool {
        if self.retired || self.consumers.is_empty() {
            return false;
        }
        if self.seeking_until.is_some_and(|deadline| now >= deadline) {
            self.seeking_until = None;
        }
        if self
            .initial_frame_until
            .is_some_and(|deadline| now >= deadline)
        {
            self.initial_frame_until = None;
        }
        self.loading
            || self.playing_or_requested
            || self.seeking_until.is_some()
            || self.initial_frame_until.is_some()
    }
}

struct PlayerFrameSlot {
    player_id: i64,
    worker_tx: Sender<WorkerMsg>,
    state: Mutex<FrameSlotState>,
}

impl PlayerFrameSlot {
    fn new(player_id: i64, worker_tx: Sender<WorkerMsg>) -> Self {
        Self {
            player_id,
            worker_tx,
            state: Mutex::new(FrameSlotState {
                retired: false,
                has_source: false,
                loading: false,
                playing_or_requested: false,
                seeking_until: None,
                initial_frame_until: None,
                latest: None,
                next_seq: 1,
                consumers: HashMap::new(),
            }),
        }
    }

    fn has_consumers(&self) -> bool {
        let guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        !guard.retired && !guard.consumers.is_empty()
    }

    fn begin_load(&self) {
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if guard.retired {
            return;
        }
        guard.has_source = true;
        guard.loading = true;
        guard.playing_or_requested = false;
        guard.seeking_until = None;
        guard.initial_frame_until = None;
        guard.latest = None;
    }

    fn mark_opened(&self, has_video: bool, now: Instant) {
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if guard.retired {
            return;
        }
        guard.loading = false;
        if has_video && guard.latest.is_none() && !guard.consumers.is_empty() {
            guard.initial_frame_until = Some(now + INITIAL_FRAME_WINDOW);
        } else {
            guard.initial_frame_until = None;
        }
    }

    fn mark_invalidated(&self) {
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        guard.has_source = false;
        guard.loading = false;
        guard.playing_or_requested = false;
        guard.seeking_until = None;
        guard.initial_frame_until = None;
        guard.latest = None;
    }

    fn set_playing(&self, playing: bool) {
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if guard.retired {
            return;
        }
        guard.playing_or_requested = playing && guard.has_source;
    }

    fn mark_seeking(&self, now: Instant) {
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if guard.retired || !guard.has_source || guard.consumers.is_empty() {
            return;
        }
        guard.seeking_until = Some(now + SEEK_FRAME_WINDOW);
    }

    fn clear_seeking(&self) {
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        guard.seeking_until = None;
    }

    fn publish(&self, width: u32, height: u32, bgra: Vec<u8>) -> Option<u64> {
        if width == 0
            || height == 0
            || width > MAX_FRAME_EDGE
            || height > MAX_FRAME_EDGE
            || u64::from(width) * u64::from(height) > MAX_FRAME_PIXELS
        {
            return None;
        }
        let expected = (width as usize)
            .checked_mul(height as usize)?
            .checked_mul(4)?;
        if bgra.len() != expected {
            return None;
        }
        let (seq, callbacks) = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if guard.retired || guard.consumers.is_empty() {
                return None;
            }
            let seq = guard.next_seq;
            guard.next_seq = guard.next_seq.saturating_add(1).max(1);
            guard.initial_frame_until = None;
            guard.seeking_until = None;
            guard.latest = Some(Arc::new(VideoFrameBuffer {
                width,
                height,
                bgra,
                sequence: seq,
            }));
            let callbacks: Vec<FrameReadyCallback> = guard
                .consumers
                .values()
                .filter_map(|cb| cb.clone())
                .collect();
            (seq, callbacks)
        };
        for cb in callbacks {
            cb(self.player_id, seq);
        }
        Some(seq)
    }

    fn clear_frame(&self) {
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        guard.latest = None;
        guard.initial_frame_until = None;
        guard.seeking_until = None;
    }

    fn retire(&self) {
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        guard.retired = true;
        guard.has_source = false;
        guard.loading = false;
        guard.playing_or_requested = false;
        guard.seeking_until = None;
        guard.initial_frame_until = None;
        guard.latest = None;
        guard.consumers.clear();
    }

    fn latest_frame(&self, after_seq: u64) -> Option<Arc<VideoFrameBuffer>> {
        let guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if guard.retired {
            return None;
        }
        guard
            .latest
            .as_ref()
            .filter(|frame| frame.sequence > after_seq)
            .cloned()
    }

    fn read_surface(
        &self,
        last_sequence: u64,
        now: Instant,
    ) -> (Option<Arc<VideoFrameBuffer>>, u32) {
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if guard.retired {
            return (None, SURFACE_FLAG_CLEAR);
        }
        let mut flags = if guard.expecting_frames(now) {
            SURFACE_FLAG_SCHEDULE_VSYNC
        } else {
            0
        };
        let Some(frame) = guard.latest.as_ref() else {
            flags |= SURFACE_FLAG_CLEAR;
            return (None, flags);
        };
        let emit_frame = if frame.sequence != 0 && frame.sequence > last_sequence {
            Some(frame.clone())
        } else {
            None
        };
        (emit_frame, flags)
    }

    fn attach_consumer(
        self: &Arc<Self>,
        on_frame: Option<FrameReadyCallback>,
    ) -> Result<Subscription, ModuleError> {
        let token = NEXT_CONSUMER_ID.fetch_add(1, Ordering::Relaxed);
        let enable_server = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if guard.retired {
                return Err(ModuleError::new(
                    "E_NOT_FOUND",
                    "Video player handle is no longer active.",
                ));
            }
            let was_empty = guard.consumers.is_empty();
            guard.consumers.insert(token, on_frame);
            if guard.has_source && !guard.loading && guard.latest.is_none() {
                guard.initial_frame_until = Some(Instant::now() + INITIAL_FRAME_WINDOW);
            }
            was_empty
        };
        if enable_server {
            let _ = self.worker_tx.send(WorkerMsg::SetFrameServer {
                player_id: self.player_id,
                enabled: true,
            });
        }
        let weak = Arc::downgrade(self);
        let detached = Arc::new(AtomicBool::new(false));
        Ok(Box::new(move || {
            if detached.swap(true, Ordering::AcqRel) {
                return;
            }
            let Some(slot) = weak.upgrade() else {
                return;
            };
            let disable_server = {
                let mut guard = slot.state.lock().unwrap_or_else(|e| e.into_inner());
                let removed = guard.consumers.remove(&token).is_some();
                if removed && guard.consumers.is_empty() {
                    guard.latest = None;
                    guard.initial_frame_until = None;
                    guard.seeking_until = None;
                    !guard.retired
                } else {
                    false
                }
            };
            if disable_server {
                let _ = slot.worker_tx.send(WorkerMsg::SetFrameServer {
                    player_id: slot.player_id,
                    enabled: false,
                });
            }
        }))
    }
}

fn active_players_table() -> &'static Mutex<HashMap<i64, Weak<PlayerFrameSlot>>> {
    static ACTIVE_PLAYERS: OnceLock<Mutex<HashMap<i64, Weak<PlayerFrameSlot>>>> = OnceLock::new();
    ACTIVE_PLAYERS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn register_active_slot(player_id: i64, slot: &Arc<PlayerFrameSlot>) {
    let mut table = active_players_table()
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    table.retain(|_, weak| weak.strong_count() > 0);
    table.insert(player_id, Arc::downgrade(slot));
}

fn unregister_active_slot(player_id: i64) {
    active_players_table()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&player_id);
}

fn lookup_active_slot(player_id: i64) -> Option<Arc<PlayerFrameSlot>> {
    let mut table = active_players_table()
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    match table.get(&player_id).and_then(Weak::upgrade) {
        Some(slot) => Some(slot),
        None => {
            table.remove(&player_id);
            None
        }
    }
}

/// Process-local weak lookup entry point for a future same-plugin host C ABI:
/// attaches a frame consumer for globally unique `player_id` and enables WinRT frame server mode.
#[allow(dead_code)]
pub(crate) fn attach_player_frame_consumer(
    player_id: i64,
    on_frame: Option<FrameReadyCallback>,
) -> Result<Subscription, ModuleError> {
    let slot = lookup_active_slot(player_id)
        .ok_or_else(|| ModuleError::new("E_NOT_FOUND", "Unknown video player handle."))?;
    slot.attach_consumer(on_frame)
}

/// Process-local lock-safe read of the latest BGRA frame for globally unique `player_id` when
/// `frame.sequence > after_seq`. Returns `None` when unattached, cleared, released, or unchanged.
#[allow(dead_code)]
pub(crate) fn latest_player_frame(player_id: i64, after_seq: u64) -> Option<Arc<VideoFrameBuffer>> {
    lookup_active_slot(player_id)?.latest_frame(after_seq)
}

// --- Desktop plugin frame surface C ABI (VideoPlayer v1, exactly 4 exported symbols) ---

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum SurfaceContentFit {
    Contain,
    Cover,
    Fill,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct SurfaceOpenProps {
    player_id: i64,
    content_fit: SurfaceContentFit,
}

fn parse_surface_open_payload(bytes: &[u8]) -> Option<SurfaceOpenProps> {
    if bytes.is_empty() || bytes.len() > MAX_SURFACE_PAYLOAD_BYTES {
        return None;
    }
    let text = std::str::from_utf8(bytes).ok()?;
    let value: serde_json::Value = serde_json::from_str(text).ok()?;
    let obj = value.as_object()?;

    let raw_id = obj.get("playerId")?;
    let player_id = raw_id.as_i64().filter(|&id| id > 0).or_else(|| {
        raw_id
            .as_f64()
            .filter(|&f| {
                f.is_finite() && f >= 1.0 && f.fract() == 0.0 && f <= 9_007_199_254_740_991.0
            })
            .map(|f| f as i64)
    })?;

    let content_fit = match obj.get("contentFit") {
        None | Some(serde_json::Value::Null) => SurfaceContentFit::Contain,
        Some(serde_json::Value::String(s)) => match s.as_str() {
            "contain" => SurfaceContentFit::Contain,
            "cover" => SurfaceContentFit::Cover,
            "fill" => SurfaceContentFit::Fill,
            _ => return None,
        },
        Some(_) => return None,
    };

    Some(SurfaceOpenProps {
        player_id,
        content_fit,
    })
}

struct SurfaceHandle {
    slot: Weak<PlayerFrameSlot>,
    _content_fit: SurfaceContentFit,
    detach: Option<Subscription>,
}

pub type SurfaceFrameEmitFn = unsafe extern "C" fn(
    context: *mut c_void,
    sequence: u64,
    width: u32,
    height: u32,
    bgra: *const u8,
    length: usize,
);

#[allow(non_snake_case)]
#[unsafe(no_mangle)]
pub extern "C" fn bake_surface_VideoPlayer_v1_name() -> *const c_char {
    c"VideoSurface".as_ptr()
}

#[allow(non_snake_case)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_surface_VideoPlayer_v1_open(
    payload: *const u8,
    length: usize,
) -> *mut c_void {
    catch_unwind(AssertUnwindSafe(|| {
        if payload.is_null() || length == 0 || length > MAX_SURFACE_PAYLOAD_BYTES {
            return std::ptr::null_mut();
        }
        let bytes = unsafe { std::slice::from_raw_parts(payload, length) };
        let Some(props) = parse_surface_open_payload(bytes) else {
            return std::ptr::null_mut();
        };
        let Some(slot) = lookup_active_slot(props.player_id) else {
            return std::ptr::null_mut();
        };
        let Ok(detach) = slot.attach_consumer(None) else {
            return std::ptr::null_mut();
        };
        let handle = SurfaceHandle {
            slot: Arc::downgrade(&slot),
            _content_fit: props.content_fit,
            detach: Some(detach),
        };
        Box::into_raw(Box::new(handle)).cast::<c_void>()
    }))
    .unwrap_or(std::ptr::null_mut())
}

#[allow(non_snake_case)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_surface_VideoPlayer_v1_read(
    handle: *mut c_void,
    last_sequence: u64,
    context: *mut c_void,
    emit: Option<SurfaceFrameEmitFn>,
) -> u32 {
    catch_unwind(AssertUnwindSafe(|| {
        if handle.is_null() {
            return 0;
        }
        let surface = unsafe { &*handle.cast::<SurfaceHandle>() };
        let Some(slot) = surface.slot.upgrade() else {
            return SURFACE_FLAG_CLEAR;
        };
        let (frame, flags) = slot.read_surface(last_sequence, Instant::now());
        if let (Some(frame), Some(emit_fn)) = (frame, emit) {
            let pixels = u64::from(frame.width) * u64::from(frame.height);
            let expected = (frame.width as usize)
                .checked_mul(frame.height as usize)
                .and_then(|n| n.checked_mul(4));
            if frame.sequence != 0
                && frame.width > 0
                && frame.height > 0
                && pixels <= MAX_SURFACE_READ_PIXELS
                && expected == Some(frame.bgra.len())
            {
                unsafe {
                    emit_fn(
                        context,
                        frame.sequence,
                        frame.width,
                        frame.height,
                        frame.bgra.as_ptr(),
                        frame.bgra.len(),
                    );
                }
            }
        }
        flags
    }))
    .unwrap_or(0)
}

#[allow(non_snake_case)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_surface_VideoPlayer_v1_close(handle: *mut c_void) {
    let _ = catch_unwind(AssertUnwindSafe(|| {
        if handle.is_null() {
            return;
        }
        let mut surface = unsafe { Box::from_raw(handle.cast::<SurfaceHandle>()) };
        if let Some(detach) = surface.detach.take() {
            detach();
        }
    }));
}

// --- Backend abstractions (WinRT MediaPlayer & MF SourceReader in prod; injected fakes in tests) ---

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum NativePlaybackState {
    None,
    Opening,
    Buffering,
    Playing,
    Paused,
}

trait MediaInstance: Send {
    fn play(&mut self) -> Result<(), String>;
    fn pause(&mut self) -> Result<(), String>;
    fn seek(&mut self, seconds: f64) -> Result<(), String>;
    fn set_muted(&mut self, muted: bool) -> Result<(), String>;
    fn set_volume(&mut self, volume: f64) -> Result<(), String>;
    fn set_rate(&mut self, rate: f64) -> Result<(), String>;
    fn position_secs(&self) -> Result<f64, String>;
    fn duration_secs(&self) -> Result<f64, String>;
    fn playback_state(&self) -> Result<NativePlaybackState, String>;
    fn natural_video_size(&self) -> Result<(u32, u32), String>;
    fn set_frame_server_enabled(&mut self, enabled: bool) -> Result<(), String>;
    fn capture_bgra_frame(&mut self) -> Result<Option<(u32, u32, Vec<u8>)>, String>;
    fn close(&mut self);
}

trait MediaBackend: Send + Sync + 'static {
    fn open(
        &self,
        source: &ValidatedVideoSource,
        player_id: i64,
        generation: u64,
        tx: Sender<WorkerMsg>,
        frame_pending: Arc<AtomicBool>,
        initial_frame_server: bool,
    ) -> Result<Box<dyn MediaInstance>, ModuleError>;
}

trait ThumbnailBackend: Send + Sync + 'static {
    fn extract_frame(
        &self,
        source: &ValidatedVideoSource,
        time_sec: f64,
    ) -> Result<DecodedFrame, ModuleError>;
    fn encode_jpeg(&self, frame: &RgbaFrame, quality: f32) -> Result<Vec<u8>, ModuleError>;
}

// --- Real WinRT MediaPlayer backend + lazy D3D11 frame-server BGRA readback ---

struct D3dCachedSurfaces {
    width: u32,
    height: u32,
    rt: ID3D11Texture2D,
    staging: ID3D11Texture2D,
    surface: IDirect3DSurface,
}

struct D3dFrameCapture {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    cached: Option<D3dCachedSurfaces>,
}

// Created, used, and dropped exclusively on the MTA worker thread.
unsafe impl Send for D3dFrameCapture {}

impl D3dFrameCapture {
    fn new() -> WinResult<Self> {
        let levels = [D3D_FEATURE_LEVEL_11_0, D3D_FEATURE_LEVEL_10_0];
        let mut device: Option<ID3D11Device> = None;
        let mut context: Option<ID3D11DeviceContext> = None;
        let hw = unsafe {
            D3D11CreateDevice(
                None::<&IDXGIAdapter>,
                D3D_DRIVER_TYPE_HARDWARE,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                Some(&levels),
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )
        };
        if hw.is_err() {
            device = None;
            context = None;
            unsafe {
                D3D11CreateDevice(
                    None::<&IDXGIAdapter>,
                    D3D_DRIVER_TYPE_WARP,
                    HMODULE::default(),
                    D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                    Some(&levels),
                    D3D11_SDK_VERSION,
                    Some(&mut device),
                    None,
                    Some(&mut context),
                )?;
            }
        }
        let device = device.ok_or_else(|| {
            windows::core::Error::from(windows::core::HRESULT(0x80004005u32 as i32))
        })?;
        let context = context.ok_or_else(|| {
            windows::core::Error::from(windows::core::HRESULT(0x80004005u32 as i32))
        })?;
        if let Ok(mt) = device.cast::<ID3D11Multithread>() {
            let _ = unsafe { mt.SetMultithreadProtected(true) };
        }
        Ok(Self {
            device,
            context,
            cached: None,
        })
    }

    fn ensure_surfaces(&mut self, width: u32, height: u32) -> WinResult<()> {
        let reuse = self
            .cached
            .as_ref()
            .is_some_and(|c| c.width == width && c.height == height);
        if !reuse {
            let rt_desc = D3D11_TEXTURE2D_DESC {
                Width: width,
                Height: height,
                MipLevels: 1,
                ArraySize: 1,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_DEFAULT,
                BindFlags: (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32,
                CPUAccessFlags: 0,
                MiscFlags: 0,
            };
            let mut rt: Option<ID3D11Texture2D> = None;
            unsafe { self.device.CreateTexture2D(&rt_desc, None, Some(&mut rt))? };
            let rt = rt.ok_or_else(|| {
                windows::core::Error::from(windows::core::HRESULT(0x8007000Eu32 as i32))
            })?;
            let dxgi: IDXGISurface = rt.cast()?;
            let surface: IDirect3DSurface =
                unsafe { CreateDirect3D11SurfaceFromDXGISurface(&dxgi)? }.cast()?;

            let staging_desc = D3D11_TEXTURE2D_DESC {
                Width: width,
                Height: height,
                MipLevels: 1,
                ArraySize: 1,
                Format: DXGI_FORMAT_B8G8R8A8_UNORM,
                SampleDesc: DXGI_SAMPLE_DESC {
                    Count: 1,
                    Quality: 0,
                },
                Usage: D3D11_USAGE_STAGING,
                BindFlags: 0,
                CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                MiscFlags: 0,
            };
            let mut staging: Option<ID3D11Texture2D> = None;
            unsafe {
                self.device
                    .CreateTexture2D(&staging_desc, None, Some(&mut staging))?
            };
            let staging = staging.ok_or_else(|| {
                windows::core::Error::from(windows::core::HRESULT(0x8007000Eu32 as i32))
            })?;
            self.cached = Some(D3dCachedSurfaces {
                width,
                height,
                rt,
                staging,
                surface,
            });
        }
        Ok(())
    }

    fn capture(
        &mut self,
        player: &MediaPlayer,
        width: u32,
        height: u32,
    ) -> Result<Vec<u8>, String> {
        self.ensure_surfaces(width, height)
            .map_err(|e| e.to_string())?;
        let surfaces = self.cached.as_ref().expect("cached D3D11 surfaces");
        player
            .CopyFrameToVideoSurface(&surfaces.surface)
            .map_err(|e| e.to_string())?;
        unsafe { self.context.CopyResource(&surfaces.staging, &surfaces.rt) };
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        unsafe {
            self.context
                .Map(&surfaces.staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                .map_err(|e| e.to_string())?;
        }
        let copied =
            unsafe { copy_mapped_bgra(mapped.pData.cast::<u8>(), width, height, mapped.RowPitch) };
        unsafe { self.context.Unmap(&surfaces.staging, 0) };
        copied
    }
}

struct WinRtMediaInstance {
    player_id: i64,
    generation: u64,
    tx: Sender<WorkerMsg>,
    frame_pending: Arc<AtomicBool>,
    player: MediaPlayer,
    session: MediaPlaybackSession,
    source: MediaSource,
    t_opened: Option<i64>,
    t_ended: Option<i64>,
    t_failed: Option<i64>,
    t_state: Option<i64>,
    t_seek: Option<i64>,
    t_size: Option<i64>,
    t_duration: Option<i64>,
    t_frame: Option<i64>,
    frame_server_enabled: bool,
    frame_capture: Option<D3dFrameCapture>,
    closed: bool,
}

// WinRT COM pointers live and drop on the MTA worker thread; `MediaPlayer` / `MediaPlaybackSession`
// / `MediaSource` are agile MTA objects in WinRT.
unsafe impl Send for WinRtMediaInstance {}

impl Drop for WinRtMediaInstance {
    fn drop(&mut self) {
        self.close();
    }
}

impl MediaInstance for WinRtMediaInstance {
    fn play(&mut self) -> Result<(), String> {
        self.player.Play().map_err(|e| e.to_string())
    }

    fn pause(&mut self) -> Result<(), String> {
        self.player.Pause().map_err(|e| e.to_string())
    }

    fn seek(&mut self, seconds: f64) -> Result<(), String> {
        self.session
            .SetPosition(secs_to_timespan(seconds))
            .map_err(|e| e.to_string())
    }

    fn set_muted(&mut self, muted: bool) -> Result<(), String> {
        self.player.SetIsMuted(muted).map_err(|e| e.to_string())
    }

    fn set_volume(&mut self, volume: f64) -> Result<(), String> {
        self.player
            .SetVolume(volume.clamp(0.0, 1.0))
            .map_err(|e| e.to_string())
    }

    fn set_rate(&mut self, rate: f64) -> Result<(), String> {
        self.session
            .SetPlaybackRate(rate.clamp(0.25, 4.0))
            .map_err(|e| e.to_string())
    }

    fn position_secs(&self) -> Result<f64, String> {
        self.session
            .Position()
            .map(|t| timespan_to_secs(t.Duration))
            .map_err(|e| e.to_string())
    }

    fn duration_secs(&self) -> Result<f64, String> {
        self.session
            .NaturalDuration()
            .map(|t| timespan_to_secs(t.Duration))
            .map_err(|e| e.to_string())
    }

    fn playback_state(&self) -> Result<NativePlaybackState, String> {
        let state = self.session.PlaybackState().map_err(|e| e.to_string())?;
        Ok(match state {
            MediaPlaybackState::Opening => NativePlaybackState::Opening,
            MediaPlaybackState::Buffering => NativePlaybackState::Buffering,
            MediaPlaybackState::Playing => NativePlaybackState::Playing,
            MediaPlaybackState::Paused => NativePlaybackState::Paused,
            _ => NativePlaybackState::None,
        })
    }

    fn natural_video_size(&self) -> Result<(u32, u32), String> {
        let w = self
            .session
            .NaturalVideoWidth()
            .map_err(|e| e.to_string())?;
        let h = self
            .session
            .NaturalVideoHeight()
            .map_err(|e| e.to_string())?;
        Ok((w, h))
    }

    fn set_frame_server_enabled(&mut self, enabled: bool) -> Result<(), String> {
        if self.closed {
            return Ok(());
        }
        if enabled == self.frame_server_enabled {
            return Ok(());
        }
        if enabled {
            let tx = self.tx.clone();
            let pending = self.frame_pending.clone();
            let player_id = self.player_id;
            let generation = self.generation;
            let token = self
                .player
                .VideoFrameAvailable(&TypedEventHandler::new(move |_, _| {
                    if !pending.swap(true, Ordering::AcqRel) {
                        let _ = tx.send(WorkerMsg::FrameAvailable {
                            player_id,
                            generation,
                        });
                    }
                    Ok(())
                }))
                .map_err(|e| e.to_string())?;
            if let Err(err) = self.player.IsVideoFrameServerEnabled().and_then(|active| {
                if active {
                    Ok(())
                } else {
                    self.player.SetIsVideoFrameServerEnabled(true)
                }
            }) {
                let _ = self.player.RemoveVideoFrameAvailable(token);
                return Err(err.to_string());
            }
            self.t_frame = Some(token);
            self.frame_server_enabled = true;
        } else {
            if let Some(t) = self.t_frame.take() {
                let _ = self.player.RemoveVideoFrameAvailable(t);
            }
            self.frame_server_enabled = false;
            self.frame_capture = None;
            self.frame_pending.store(false, Ordering::Release);
            // Switching a loaded WinRT player back to compositor mode can stall the
            // next seek. Release capture resources now and keep its mode until close.
        }
        Ok(())
    }

    fn capture_bgra_frame(&mut self) -> Result<Option<(u32, u32, Vec<u8>)>, String> {
        if self.closed || !self.frame_server_enabled {
            return Ok(None);
        }
        let (nat_w, nat_h) = self.natural_video_size()?;
        let Some((width, height)) = bounded_frame_size(nat_w, nat_h) else {
            return Ok(None);
        };
        if self.frame_capture.is_none() {
            self.frame_capture = Some(D3dFrameCapture::new().map_err(|e| e.to_string())?);
        }
        let capture = self.frame_capture.as_mut().expect("D3D11 frame capture");
        let bgra = capture.capture(&self.player, width, height)?;
        Ok(Some((width, height, bgra)))
    }

    fn close(&mut self) {
        if self.closed {
            return;
        }
        self.closed = true;
        if let Some(t) = self.t_frame.take() {
            let _ = self.player.RemoveVideoFrameAvailable(t);
        }
        if self.frame_server_enabled {
            self.frame_server_enabled = false;
            let _ = self.player.SetIsVideoFrameServerEnabled(false);
        }
        self.frame_capture = None;
        self.frame_pending.store(false, Ordering::Release);
        if let Some(t) = self.t_opened.take() {
            let _ = self.player.RemoveMediaOpened(t);
        }
        if let Some(t) = self.t_ended.take() {
            let _ = self.player.RemoveMediaEnded(t);
        }
        if let Some(t) = self.t_failed.take() {
            let _ = self.player.RemoveMediaFailed(t);
        }
        if let Some(t) = self.t_state.take() {
            let _ = self.session.RemovePlaybackStateChanged(t);
        }
        if let Some(t) = self.t_seek.take() {
            let _ = self.session.RemoveSeekCompleted(t);
        }
        if let Some(t) = self.t_size.take() {
            let _ = self.session.RemoveNaturalVideoSizeChanged(t);
        }
        if let Some(t) = self.t_duration.take() {
            let _ = self.session.RemoveNaturalDurationChanged(t);
        }
        let _ = self.player.Pause();
        let _ = self.player.Close();
        let _ = self.source.Close();
    }
}

struct WinRtMediaBackend;

impl WinRtMediaBackend {
    fn open_winrt(
        source: &ValidatedVideoSource,
        player_id: i64,
        generation: u64,
        tx: Sender<WorkerMsg>,
        frame_pending: Arc<AtomicBool>,
        initial_frame_server: bool,
    ) -> WinResult<WinRtMediaInstance> {
        ensure_winrt_mta();
        let uri = Uri::CreateUri(&HSTRING::from(source.winrt_uri()))?;
        let media_source = MediaSource::CreateFromUri(&uri)?;
        let player = MediaPlayer::new()?;
        let session = player.PlaybackSession()?;
        player.SetAutoPlay(false)?;
        // Never hijack OS SystemMediaTransportControls from AttachmentAudio.
        if let Ok(cmd) = player.CommandManager() {
            let _ = cmd.SetIsEnabled(false);
        }

        let mut instance = WinRtMediaInstance {
            player_id,
            generation,
            tx: tx.clone(),
            frame_pending,
            player,
            session,
            source: media_source,
            t_opened: None,
            t_ended: None,
            t_failed: None,
            t_state: None,
            t_seek: None,
            t_size: None,
            t_duration: None,
            t_frame: None,
            frame_server_enabled: false,
            frame_capture: None,
            closed: false,
        };

        let s = tx.clone();
        instance.t_opened = Some(instance.player.MediaOpened(&TypedEventHandler::new(
            move |_, _| {
                let _ = s.send(WorkerMsg::MediaOpened {
                    player_id,
                    generation,
                });
                Ok(())
            },
        ))?);

        let s = tx.clone();
        instance.t_ended = Some(instance.player.MediaEnded(&TypedEventHandler::new(
            move |_, _| {
                let _ = s.send(WorkerMsg::MediaEnded {
                    player_id,
                    generation,
                });
                Ok(())
            },
        ))?);

        let s = tx.clone();
        instance.t_failed =
            Some(instance.player.MediaFailed(&TypedEventHandler::<
                MediaPlayer,
                MediaPlayerFailedEventArgs,
            >::new(move |_, args| {
                let detail = args
                    .as_ref()
                    .and_then(|a| a.ErrorMessage().ok())
                    .map(|m| m.to_string())
                    .filter(|m| !m.is_empty())
                    .unwrap_or_else(|| "Video playback failed.".to_owned());
                let _ = s.send(WorkerMsg::MediaFailed {
                    player_id,
                    generation,
                    reason: detail,
                });
                Ok(())
            }))?);

        let s = tx.clone();
        instance.t_state = Some(
            instance
                .session
                .PlaybackStateChanged(&TypedEventHandler::new(move |_, _| {
                    let _ = s.send(WorkerMsg::StateChanged {
                        player_id,
                        generation,
                    });
                    Ok(())
                }))?,
        );

        let s = tx.clone();
        instance.t_seek = Some(instance.session.SeekCompleted(&TypedEventHandler::new(
            move |_, _| {
                let _ = s.send(WorkerMsg::SeekCompleted {
                    player_id,
                    generation,
                });
                Ok(())
            },
        ))?);

        let s = tx.clone();
        instance.t_size = Some(instance.session.NaturalVideoSizeChanged(
            &TypedEventHandler::new(move |_, _| {
                let _ = s.send(WorkerMsg::SizeChanged {
                    player_id,
                    generation,
                });
                Ok(())
            }),
        )?);

        let s = tx;
        instance.t_duration = Some(instance.session.NaturalDurationChanged(
            &TypedEventHandler::new(move |_, _| {
                let _ = s.send(WorkerMsg::DurationChanged {
                    player_id,
                    generation,
                });
                Ok(())
            }),
        )?);

        // Only enable WinRT frame server when a consumer is already attached.
        if initial_frame_server {
            let _ = instance.set_frame_server_enabled(true);
        }

        instance.player.SetSource(&instance.source)?;
        Ok(instance)
    }
}

impl MediaBackend for WinRtMediaBackend {
    fn open(
        &self,
        source: &ValidatedVideoSource,
        player_id: i64,
        generation: u64,
        tx: Sender<WorkerMsg>,
        frame_pending: Arc<AtomicBool>,
        initial_frame_server: bool,
    ) -> Result<Box<dyn MediaInstance>, ModuleError> {
        Self::open_winrt(
            source,
            player_id,
            generation,
            tx,
            frame_pending,
            initial_frame_server,
        )
        .map(|inst| Box::new(inst) as Box<dyn MediaInstance>)
        .map_err(|e| ModuleError::new("E_FAILED", format!("VideoPlayer.load: {e}")))
    }
}

// --- Real Media Foundation SourceReader + WinRT BitmapEncoder thumbnail backend ---

struct MfSessionGuard;

impl MfSessionGuard {
    fn start() -> WinResult<Self> {
        ensure_winrt_mta();
        unsafe { MFStartup(MF_VERSION, MFSTARTUP_FULL)? };
        Ok(Self)
    }
}

impl Drop for MfSessionGuard {
    fn drop(&mut self) {
        let _ = unsafe { MFShutdown() };
    }
}

fn propvariant_i64(value: i64) -> PROPVARIANT {
    PROPVARIANT {
        Anonymous: PROPVARIANT_0 {
            Anonymous: ManuallyDrop::new(PROPVARIANT_0_0 {
                vt: VT_I8,
                wReserved1: 0,
                wReserved2: 0,
                wReserved3: 0,
                Anonymous: PROPVARIANT_0_0_0 { hVal: value },
            }),
        },
    }
}

fn wide_null(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

struct MfThumbnailBackend;

// RGB32 can include decoder padding below and to the right of the source picture.
// Crop after normalizing signed stride so bottom-up buffers keep the right first row.
fn visible_frame(mut frame: RgbaFrame, size: Option<u64>) -> RgbaFrame {
    let Some(size) = size else { return frame };
    let (w, h) = ((size >> 32) as u32, size as u32);
    if w == 0 || h == 0 || w > frame.width || h > frame.height {
        return frame;
    }
    let row = w as usize * 4;
    if w != frame.width {
        for y in 1..h as usize {
            let start = y * frame.width as usize * 4;
            frame.pixels.copy_within(start..start + row, y * row);
        }
    }
    frame.pixels.truncate(row * h as usize);
    frame.width = w;
    frame.height = h;
    frame
}

fn before_request(start: i64, duration: i64, target: i64) -> bool {
    start < target && start.saturating_add(duration.max(1)) <= target
}

impl MfThumbnailBackend {
    fn read_rotation(reader: &IMFSourceReader, stream: u32) -> VideoRotation {
        if let Ok(native) = unsafe { reader.GetNativeMediaType(stream, 0) } {
            if let Ok(rot) = unsafe { native.GetUINT32(&MF_MT_VIDEO_ROTATION) } {
                return VideoRotation::from_mf_u32(rot);
            }
        }
        if let Ok(current) = unsafe { reader.GetCurrentMediaType(stream) } {
            if let Ok(rot) = unsafe { current.GetUINT32(&MF_MT_VIDEO_ROTATION) } {
                return VideoRotation::from_mf_u32(rot);
            }
        }
        VideoRotation::Deg0
    }

    fn read_frame_geometry(
        reader: &IMFSourceReader,
        stream: u32,
    ) -> Result<(u32, u32, i32), ModuleError> {
        let media_type = unsafe { reader.GetCurrentMediaType(stream) }.map_err(|e| {
            ModuleError::new(
                "E_FAILED",
                format!("VideoPlayer.thumbnail: cannot inspect video type ({e})."),
            )
        })?;
        let packed = unsafe { media_type.GetUINT64(&MF_MT_FRAME_SIZE) }.map_err(|e| {
            ModuleError::new(
                "E_FAILED",
                format!("VideoPlayer.thumbnail: missing frame size ({e})."),
            )
        })?;
        let width = (packed >> 32) as u32;
        let height = (packed & 0xFFFF_FFFF) as u32;
        if width == 0
            || height == 0
            || u64::from(width) * u64::from(height) > MAX_THUMBNAIL_FRAME_PIXELS
        {
            return Err(ModuleError::new(
                "E_FAILED",
                format!("VideoPlayer.thumbnail: invalid frame dimensions {width}x{height}."),
            ));
        }
        let stride = match unsafe { media_type.GetUINT32(&MF_MT_DEFAULT_STRIDE) } {
            Ok(raw) if (raw as i32) != 0 => raw as i32,
            _ => i32::try_from(width)
                .ok()
                .and_then(|w| w.checked_mul(4))
                .ok_or_else(|| {
                    ModuleError::new("E_FAILED", "VideoPlayer.thumbnail: stride overflow.")
                })?,
        };
        Ok((width, height, stride))
    }

    fn sample_to_rgba(
        sample: &IMFSample,
        width: u32,
        height: u32,
        default_stride: i32,
    ) -> Result<RgbaFrame, ModuleError> {
        let buffer: IMFMediaBuffer =
            unsafe { sample.ConvertToContiguousBuffer() }.map_err(|e| {
                ModuleError::new(
                    "E_FAILED",
                    format!("VideoPlayer.thumbnail: cannot read sample buffer ({e})."),
                )
            })?;
        if let Ok(buf2d) = buffer.cast::<IMF2DBuffer>() {
            let mut scanline0: *mut u8 = std::ptr::null_mut();
            let mut pitch: i32 = 0;
            if unsafe { buf2d.Lock2D(&mut scanline0, &mut pitch) }.is_ok() {
                let result = if scanline0.is_null() {
                    Err(ModuleError::new(
                        "E_FAILED",
                        "VideoPlayer.thumbnail: null 2D scanline.",
                    ))
                } else {
                    unsafe { copy_rgb32_to_rgba(scanline0, width, height, pitch, true, None) }
                };
                let _ = unsafe { buf2d.Unlock2D() };
                return result;
            }
        }
        let mut ptr: *mut u8 = std::ptr::null_mut();
        let mut current_len: u32 = 0;
        unsafe { buffer.Lock(&mut ptr, None, Some(&mut current_len)) }.map_err(|e| {
            ModuleError::new(
                "E_FAILED",
                format!("VideoPlayer.thumbnail: cannot lock media buffer ({e})."),
            )
        })?;
        let result = if ptr.is_null() {
            Err(ModuleError::new(
                "E_FAILED",
                "VideoPlayer.thumbnail: null media buffer.",
            ))
        } else {
            unsafe {
                copy_rgb32_to_rgba(
                    ptr,
                    width,
                    height,
                    default_stride,
                    false,
                    Some(current_len as usize),
                )
            }
        };
        let _ = unsafe { buffer.Unlock() };
        result
    }

    fn read_all_stream(stream: &InMemoryRandomAccessStream) -> WinResult<Vec<u8>> {
        let size = stream.Size()?;
        let len = u32::try_from(size).map_err(|_| {
            windows::core::Error::from(windows::core::HRESULT(0x8007000E_u32 as i32))
        })?;
        stream.Seek(0)?;
        let reader = DataReader::CreateDataReader(stream)?;
        let loaded = reader.LoadAsync(len)?.join()? as usize;
        let mut out = vec![0u8; loaded];
        if loaded > 0 {
            reader.ReadBytes(&mut out)?;
        }
        let _ = reader.DetachStream()?;
        Ok(out)
    }

    fn encode_jpeg_winrt(frame: &RgbaFrame, quality: f32) -> WinResult<Vec<u8>> {
        ensure_winrt_mta();
        let stream = InMemoryRandomAccessStream::new()?;
        let props = BitmapPropertySet::new()?;
        let value = PropertyValue::CreateSingle(quality.clamp(0.1, 1.0))?;
        let typed = BitmapTypedValue::Create(&value, PropertyType::Single)?;
        props.Insert(&HSTRING::from("ImageQuality"), &typed)?;
        let encoder = BitmapEncoder::CreateWithEncodingOptionsAsync(
            BitmapEncoder::JpegEncoderId()?,
            &stream,
            &props,
        )?
        .join()?;
        encoder.SetPixelData(
            BitmapPixelFormat::Rgba8,
            BitmapAlphaMode::Ignore,
            frame.width,
            frame.height,
            96.0,
            96.0,
            &frame.pixels,
        )?;
        encoder.FlushAsync()?.join()?;
        Self::read_all_stream(&stream)
    }
}

impl ThumbnailBackend for MfThumbnailBackend {
    fn extract_frame(
        &self,
        source: &ValidatedVideoSource,
        time_sec: f64,
    ) -> Result<DecodedFrame, ModuleError> {
        let _mf = MfSessionGuard::start().map_err(|e| {
            ModuleError::new(
                "E_FAILED",
                format!("VideoPlayer.thumbnail: Media Foundation startup failed ({e})."),
            )
        })?;

        let mut attrs: Option<IMFAttributes> = None;
        unsafe { MFCreateAttributes(&mut attrs, 1) }.map_err(|e| {
            ModuleError::new(
                "E_FAILED",
                format!("VideoPlayer.thumbnail: attribute setup failed ({e})."),
            )
        })?;
        let attrs = attrs.ok_or_else(|| {
            ModuleError::new(
                "E_FAILED",
                "VideoPlayer.thumbnail: missing attributes object.",
            )
        })?;
        unsafe { attrs.SetUINT32(&MF_SOURCE_READER_ENABLE_VIDEO_PROCESSING, 1) }.map_err(|e| {
            ModuleError::new(
                "E_FAILED",
                format!("VideoPlayer.thumbnail: video processing flag failed ({e})."),
            )
        })?;

        let wide_url = wide_null(&source.mf_url());
        let reader = unsafe { MFCreateSourceReaderFromURL(PCWSTR(wide_url.as_ptr()), &attrs) }
            .map_err(|e| {
                ModuleError::new(
                    "E_FAILED",
                    format!("VideoPlayer.thumbnail: cannot open video source ({e})."),
                )
            })?;

        let all_streams = MF_SOURCE_READER_ALL_STREAMS.0 as u32;
        let video_stream = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
        // Disable every stream (especially audio), then select only the primary video stream.
        unsafe { reader.SetStreamSelection(all_streams, false) }.map_err(|e| {
            ModuleError::new(
                "E_FAILED",
                format!("VideoPlayer.thumbnail: stream deselection failed ({e})."),
            )
        })?;
        unsafe { reader.SetStreamSelection(video_stream, true) }.map_err(|e| {
            ModuleError::new(
                "E_FAILED",
                format!("VideoPlayer.thumbnail: video stream missing ({e})."),
            )
        })?;

        let rotation = Self::read_rotation(&reader, video_stream);

        let rgb_type = unsafe { MFCreateMediaType() }.map_err(|e| {
            ModuleError::new(
                "E_FAILED",
                format!("VideoPlayer.thumbnail: media type allocation failed ({e})."),
            )
        })?;
        unsafe { rgb_type.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video) }
            .map_err(|e| ModuleError::new("E_FAILED", format!("VideoPlayer.thumbnail: {e}")))?;
        unsafe { rgb_type.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_RGB32) }
            .map_err(|e| ModuleError::new("E_FAILED", format!("VideoPlayer.thumbnail: {e}")))?;
        unsafe { reader.SetCurrentMediaType(video_stream, None, &rgb_type) }.map_err(|e| {
            ModuleError::new(
                "E_FAILED",
                format!("VideoPlayer.thumbnail: cannot decode video to RGB32 ({e})."),
            )
        })?;

        let seek_100ns = secs_to_timespan(time_sec).Duration;
        if seek_100ns > 0 {
            let pos = propvariant_i64(seek_100ns);
            let guid_null = GUID::zeroed();
            unsafe { reader.SetCurrentPosition(&guid_null, &pos) }.map_err(|e| {
                ModuleError::new(
                    "E_FAILED",
                    format!("VideoPlayer.thumbnail: seek failed ({e})."),
                )
            })?;
        }

        let (mut width, mut height, mut stride) = Self::read_frame_geometry(&reader, video_stream)?;
        for _ in 0..MAX_THUMBNAIL_READ_ATTEMPTS {
            let mut flags: u32 = 0;
            let mut sample: Option<IMFSample> = None;
            unsafe {
                reader.ReadSample(
                    video_stream,
                    0,
                    None,
                    Some(&mut flags),
                    None,
                    Some(&mut sample),
                )
            }
            .map_err(|e| {
                ModuleError::new(
                    "E_FAILED",
                    format!("VideoPlayer.thumbnail: sample read failed ({e})."),
                )
            })?;

            if (flags & (MF_SOURCE_READERF_ERROR.0 as u32)) != 0 {
                return Err(ModuleError::new(
                    "E_FAILED",
                    "VideoPlayer.thumbnail: stream reported a decoder error.",
                ));
            }
            if (flags & (MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED.0 as u32)) != 0 {
                (width, height, stride) = Self::read_frame_geometry(&reader, video_stream)?;
            }
            if let Some(sample) = sample {
                // Media Foundation seeks to a sync sample. Decode forward to the requested frame.
                if seek_100ns > 0 {
                    let start = unsafe { sample.GetSampleTime() }.map_err(|e| {
                        ModuleError::new(
                            "E_FAILED",
                            format!("VideoPlayer.thumbnail: missing timestamp ({e})."),
                        )
                    })?;
                    let duration = unsafe { sample.GetSampleDuration() }.unwrap_or(0);
                    if before_request(start, duration, seek_100ns) {
                        continue;
                    }
                }
                let size = unsafe { reader.GetNativeMediaType(video_stream, 0) }
                    .and_then(|ty| unsafe { ty.GetUINT64(&MF_MT_FRAME_SIZE) })
                    .ok();
                let frame =
                    visible_frame(Self::sample_to_rgba(&sample, width, height, stride)?, size);
                return Ok(DecodedFrame { frame, rotation });
            }
            if (flags & (MF_SOURCE_READERF_ENDOFSTREAM.0 as u32)) != 0 {
                break;
            }
            if (flags & (MF_SOURCE_READERF_STREAMTICK.0 as u32)) != 0 {
                continue;
            }
        }
        Err(ModuleError::new(
            "E_FAILED",
            "VideoPlayer.thumbnail: could not decode a video frame.",
        ))
    }

    fn encode_jpeg(&self, frame: &RgbaFrame, quality: f32) -> Result<Vec<u8>, ModuleError> {
        Self::encode_jpeg_winrt(frame, quality).map_err(|e| {
            ModuleError::new(
                "E_FAILED",
                format!("VideoPlayer.thumbnail: JPEG encode failed ({e})."),
            )
        })
    }
}

// --- Ordered worker actor managing all player tracks ---

enum WorkerMsg {
    Create {
        player_id: i64,
        slot: Arc<PlayerFrameSlot>,
    },
    Load {
        player_id: i64,
        raw_uri: String,
        source: ValidatedVideoSource,
        reply: Sender<Result<(), ModuleError>>,
    },
    LoadInvalid {
        player_id: i64,
    },
    Clear {
        player_id: i64,
    },
    Play {
        player_id: i64,
    },
    Pause {
        player_id: i64,
    },
    Seek {
        player_id: i64,
        seconds: f64,
    },
    Configure {
        player_id: i64,
        options: VideoPlaybackOptions,
    },
    Release {
        player_id: i64,
    },
    SetFrameServer {
        player_id: i64,
        enabled: bool,
    },
    FrameAvailable {
        player_id: i64,
        generation: u64,
    },
    MediaOpened {
        player_id: i64,
        generation: u64,
    },
    MediaEnded {
        player_id: i64,
        generation: u64,
    },
    MediaFailed {
        player_id: i64,
        generation: u64,
        reason: String,
    },
    StateChanged {
        player_id: i64,
        generation: u64,
    },
    SeekCompleted {
        player_id: i64,
        generation: u64,
    },
    SizeChanged {
        player_id: i64,
        generation: u64,
    },
    DurationChanged {
        player_id: i64,
        generation: u64,
    },
    Quit,
}

struct TrackState {
    id: i64,
    generation: u64,
    slot: Arc<PlayerFrameSlot>,
    frame_server_wanted: bool,
    frame_pending: Arc<AtomicBool>,
    settings: PlaybackSettings,
    media: Option<Box<dyn MediaInstance>>,
    prepared: bool,
    requested: bool,
    playing: bool,
    ended: bool,
    paused_by_command: bool,
    duration: f64,
    pending_seek: Option<f64>,
    last_size: Option<(u32, u32)>,
    pending_load: Option<Sender<Result<(), ModuleError>>>,
    load_deadline: Option<Instant>,
    next_tick: Option<Instant>,
}

impl TrackState {
    fn new(id: i64, slot: Arc<PlayerFrameSlot>) -> Self {
        Self {
            id,
            generation: 0,
            frame_server_wanted: slot.has_consumers(),
            slot,
            frame_pending: Arc::new(AtomicBool::new(false)),
            settings: PlaybackSettings::default(),
            media: None,
            prepared: false,
            requested: false,
            playing: false,
            ended: false,
            paused_by_command: false,
            duration: 0.0,
            pending_seek: None,
            last_size: None,
            pending_load: None,
            load_deadline: None,
            next_tick: None,
        }
    }

    fn wake(&self) -> Option<Instant> {
        match (self.load_deadline, self.next_tick) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (Some(a), None) => Some(a),
            (None, Some(b)) => Some(b),
            (None, None) => None,
        }
    }

    fn set_requested(&mut self, next: bool, emit: &dyn Fn(VideoPlayerEvent)) {
        if self.requested != next {
            self.requested = next;
            emit(flag_event(self.id, VideoPlayerEventKind::Requested, next));
        }
    }

    fn set_playing(&mut self, next: bool, emit: &dyn Fn(VideoPlayerEvent)) {
        if self.playing != next {
            self.playing = next;
            emit(flag_event(self.id, VideoPlayerEventKind::Playing, next));
        }
    }

    fn settle_pending_load(&mut self, result: Result<(), ModuleError>) {
        self.load_deadline = None;
        if let Some(reply) = self.pending_load.take() {
            let _ = reply.send(result);
        }
    }

    fn teardown_media(&mut self, cancel_reason: &str, emit: &dyn Fn(VideoPlayerEvent)) {
        self.generation = self.generation.wrapping_add(1);
        self.frame_pending.store(false, Ordering::Release);
        self.slot.mark_invalidated();
        self.settle_pending_load(Err(ModuleError::new("E_CANCELLED", cancel_reason)));
        if let Some(mut media) = self.media.take() {
            media.close();
        }
        self.prepared = false;
        self.ended = false;
        self.paused_by_command = false;
        self.duration = 0.0;
        self.pending_seek = None;
        self.last_size = None;
        self.next_tick = None;
        self.set_playing(false, emit);
        self.set_requested(false, emit);
    }

    fn capture_and_publish_frame(&mut self) {
        if !self.frame_server_wanted || !self.slot.has_consumers() {
            return;
        }
        let Some(media) = self.media.as_mut() else {
            return;
        };
        if let Ok(Some((width, height, bgra))) = media.capture_bgra_frame() {
            let _ = self.slot.publish(width, height, bgra);
        }
    }

    fn set_frame_server(&mut self, enabled: bool) {
        self.frame_server_wanted = enabled;
        if !enabled {
            self.frame_pending.store(false, Ordering::Release);
            self.slot.clear_frame();
        }
        if let Some(media) = self.media.as_mut() {
            let _ = media.set_frame_server_enabled(enabled);
        }
        if enabled && self.prepared {
            self.capture_and_publish_frame();
        }
    }

    fn on_frame_available(&mut self, generation: u64) {
        self.frame_pending.store(false, Ordering::Release);
        if self.generation != generation {
            return;
        }
        self.capture_and_publish_frame();
    }

    fn apply_settings_to_media(&mut self) {
        let Some(media) = self.media.as_mut() else {
            return;
        };
        let _ = media.set_muted(self.settings.muted);
        let _ = media.set_volume(self.settings.volume);
        let _ = media.set_rate(self.settings.playback_rate);
    }

    fn emit_size_if_known(&mut self, emit: &dyn Fn(VideoPlayerEvent)) {
        let Some(media) = self.media.as_ref() else {
            return;
        };
        if let Ok((w, h)) = media.natural_video_size() {
            if w > 0 && h > 0 && self.last_size != Some((w, h)) {
                self.last_size = Some((w, h));
                emit(size_event(self.id, w, h));
            }
        }
    }

    fn emit_progress(&mut self, emit: &dyn Fn(VideoPlayerEvent)) {
        let Some(media) = self.media.as_ref() else {
            return;
        };
        if let Ok(dur) = media.duration_secs() {
            if dur.is_finite() && dur >= 0.0 {
                self.duration = dur;
            }
        }
        let pos = media
            .position_secs()
            .map(|p| clamp_position(p, self.duration))
            .unwrap_or(0.0);
        emit(progress_event(self.id, pos, self.duration));
    }

    fn start_load(
        &mut self,
        raw_uri: String,
        source: &ValidatedVideoSource,
        reply: Sender<Result<(), ModuleError>>,
        backend: &dyn MediaBackend,
        tx: &Sender<WorkerMsg>,
        emit: &dyn Fn(VideoPlayerEvent),
    ) {
        let resume_after_open = self.requested && self.media.is_none();
        self.teardown_media("Superseded by a newer video load.", emit);
        self.slot.begin_load();
        let generation = self.generation;
        let frame_server = self.frame_server_wanted && self.slot.has_consumers();
        match backend.open(
            source,
            self.id,
            generation,
            tx.clone(),
            self.frame_pending.clone(),
            frame_server,
        ) {
            Ok(media) => {
                self.media = Some(media);
                self.apply_settings_to_media();
                self.pending_load = Some(reply);
                self.load_deadline = Some(Instant::now() + LOAD_TIMEOUT);
                emit(source_event(self.id, Some(raw_uri)));
                emit(status_event(self.id, "loading"));
                if resume_after_open {
                    self.set_requested(true, emit);
                    self.slot.set_playing(true);
                }
            }
            Err(err) => {
                self.slot.mark_invalidated();
                emit(status_event(self.id, "error"));
                let _ = reply.send(Err(err));
            }
        }
    }

    fn on_opened(&mut self, generation: u64, now: Instant, emit: &dyn Fn(VideoPlayerEvent)) {
        if self.generation != generation || self.media.is_none() {
            return;
        }
        self.prepared = true;
        self.apply_settings_to_media();
        if let Some(target) = self.pending_seek.take() {
            if let Some(media) = self.media.as_mut() {
                let dur = media.duration_secs().unwrap_or(0.0);
                let _ = media.seek(clamp_position(target, dur));
            }
        }
        let has_video = self
            .media
            .as_ref()
            .and_then(|m| m.natural_video_size().ok())
            .is_some_and(|(w, h)| w > 0 && h > 0);
        self.slot.mark_opened(has_video, now);
        emit(status_event(self.id, "readyToPlay"));
        self.emit_size_if_known(emit);
        self.emit_progress(emit);
        if self.frame_server_wanted {
            self.capture_and_publish_frame();
        }
        self.settle_pending_load(Ok(()));
        if self.requested && !self.paused_by_command {
            if let Some(media) = self.media.as_mut() {
                let _ = media.set_rate(self.settings.playback_rate);
                if media.play().is_ok() {
                    self.slot.set_playing(true);
                    self.next_tick = Some(now + PROGRESS_INTERVAL);
                }
            }
        }
    }

    fn on_failed(&mut self, generation: u64, reason: String, emit: &dyn Fn(VideoPlayerEvent)) {
        if self.generation != generation {
            return;
        }
        self.settle_pending_load(Err(ModuleError::new("E_FAILED", reason)));
        self.frame_pending.store(false, Ordering::Release);
        self.slot.mark_invalidated();
        if let Some(mut media) = self.media.take() {
            media.close();
        }
        self.generation = self.generation.wrapping_add(1);
        self.prepared = false;
        self.ended = false;
        self.next_tick = None;
        self.set_playing(false, emit);
        self.set_requested(false, emit);
        emit(status_event(self.id, "error"));
    }

    fn on_ended(&mut self, generation: u64, now: Instant, emit: &dyn Fn(VideoPlayerEvent)) {
        if self.generation != generation || !self.prepared {
            return;
        }
        self.ended = true;
        if self.settings.looping && !self.paused_by_command && self.requested {
            self.ended = false;
            if let Some(media) = self.media.as_mut() {
                let _ = media.seek(0.0);
                let _ = media.set_rate(self.settings.playback_rate);
                let _ = media.play();
                self.slot.set_playing(true);
                self.next_tick = Some(now + PROGRESS_INTERVAL);
            }
            return;
        }
        if let Some(media) = self.media.as_mut() {
            let _ = media.pause();
        }
        self.slot.set_playing(false);
        self.next_tick = None;
        self.set_playing(false, emit);
        self.set_requested(false, emit);
        emit(event_base(self.id, VideoPlayerEventKind::Ended));
    }

    fn on_state_changed(&mut self, generation: u64, now: Instant, emit: &dyn Fn(VideoPlayerEvent)) {
        if self.generation != generation || !self.prepared {
            return;
        }
        let state = self
            .media
            .as_ref()
            .and_then(|m| m.playback_state().ok())
            .unwrap_or(NativePlaybackState::None);
        let is_playing = state == NativePlaybackState::Playing && self.requested;
        self.slot
            .set_playing(is_playing || (self.requested && state == NativePlaybackState::Buffering));
        self.set_playing(is_playing, emit);
        self.next_tick = is_playing.then_some(now + PROGRESS_INTERVAL);
        self.emit_progress(emit);
    }

    fn play(&mut self, now: Instant, emit: &dyn Fn(VideoPlayerEvent)) {
        self.paused_by_command = false;
        self.set_requested(true, emit);
        if !self.prepared {
            if self.pending_load.is_some() {
                self.slot.set_playing(true);
            }
            return;
        }
        let should_seek_zero = self.ended;
        self.ended = false;
        let Some(media) = self.media.as_mut() else {
            return;
        };
        if should_seek_zero {
            let _ = media.seek(0.0);
        }
        let _ = media.set_rate(self.settings.playback_rate);
        if media.play().is_ok() {
            self.slot.set_playing(true);
            self.next_tick = Some(now + PROGRESS_INTERVAL);
            if matches!(media.playback_state(), Ok(NativePlaybackState::Playing)) {
                self.set_playing(true, emit);
            }
        }
    }

    fn pause(&mut self, emit: &dyn Fn(VideoPlayerEvent)) {
        self.paused_by_command = true;
        self.set_requested(false, emit);
        self.set_playing(false, emit);
        self.slot.set_playing(false);
        self.next_tick = None;
        if let Some(media) = self.media.as_mut() {
            let _ = media.pause();
        }
    }

    fn seek(&mut self, seconds: f64, now: Instant, emit: &dyn Fn(VideoPlayerEvent)) {
        if !seconds.is_finite() {
            return;
        }
        self.ended = false;
        if !self.prepared {
            self.pending_seek = Some(seconds.clamp(0.0, MAX_SEEK_SECONDS));
            return;
        }
        let target = clamp_position(seconds, self.duration);
        self.slot.mark_seeking(now);
        if let Some(media) = self.media.as_mut() {
            let _ = media.seek(target);
        }
        emit(progress_event(self.id, target, self.duration));
    }

    fn configure(&mut self, options: &VideoPlaybackOptions) {
        self.settings.apply(options);
        self.apply_settings_to_media();
    }

    fn clear(&mut self, emit: &dyn Fn(VideoPlayerEvent)) {
        self.teardown_media("Video player cleared.", emit);
        emit(source_event(self.id, None));
        emit(status_event(self.id, "idle"));
    }

    fn fail_invalid_source(&mut self, emit: &dyn Fn(VideoPlayerEvent)) {
        self.teardown_media("Invalid video source.", emit);
        emit(status_event(self.id, "error"));
    }
}

struct ListenerRegistry {
    listeners: Mutex<HashMap<u64, EventListener>>,
}

impl ListenerRegistry {
    fn new() -> Self {
        Self {
            listeners: Mutex::new(HashMap::new()),
        }
    }

    fn add(&self, emit: Box<dyn Fn(VideoPlayerEvent) + Send + Sync>) -> u64 {
        let token = NEXT_LISTENER_ID.fetch_add(1, Ordering::Relaxed);
        let listener: EventListener = Arc::from(emit);
        self.listeners
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(token, listener);
        token
    }

    fn remove(&self, token: u64) {
        self.listeners
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&token);
    }

    fn clear(&self) {
        self.listeners
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
    }

    fn dispatch(&self, event: VideoPlayerEvent) {
        let snapshot: Vec<EventListener> = self
            .listeners
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .values()
            .cloned()
            .collect();
        for listener in snapshot {
            listener(event.clone());
        }
    }
}

fn run_worker(
    rx: Receiver<WorkerMsg>,
    tx: Sender<WorkerMsg>,
    backend: Arc<dyn MediaBackend>,
    listeners: Arc<ListenerRegistry>,
    live: Arc<AtomicBool>,
) {
    ensure_winrt_mta();
    let mut tracks: HashMap<i64, TrackState> = HashMap::new();
    let emit = |event: VideoPlayerEvent| {
        if live.load(Ordering::Acquire) {
            listeners.dispatch(event);
        }
    };

    while live.load(Ordering::Acquire) {
        let next_wake = tracks.values().filter_map(TrackState::wake).min();
        let message = match next_wake {
            Some(deadline) => rx
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .ok(),
            None => rx.recv().ok(),
        };

        let now = Instant::now();
        if let Some(msg) = message {
            match msg {
                WorkerMsg::Quit => break,
                WorkerMsg::Create { player_id, slot } => {
                    tracks
                        .entry(player_id)
                        .or_insert_with(|| TrackState::new(player_id, slot));
                }
                WorkerMsg::Load {
                    player_id,
                    raw_uri,
                    source,
                    reply,
                } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        track.start_load(raw_uri, &source, reply, backend.as_ref(), &tx, &emit);
                    } else {
                        let _ = reply.send(Err(ModuleError::new(
                            "E_NOT_FOUND",
                            "Unknown video player handle.",
                        )));
                    }
                }
                WorkerMsg::LoadInvalid { player_id } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        track.fail_invalid_source(&emit);
                    }
                }
                WorkerMsg::Clear { player_id } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        track.clear(&emit);
                    }
                }
                WorkerMsg::Play { player_id } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        track.play(now, &emit);
                    }
                }
                WorkerMsg::Pause { player_id } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        track.pause(&emit);
                    }
                }
                WorkerMsg::Seek { player_id, seconds } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        track.seek(seconds, now, &emit);
                    }
                }
                WorkerMsg::Configure { player_id, options } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        track.configure(&options);
                    }
                }
                WorkerMsg::Release { player_id } => {
                    if let Some(mut track) = tracks.remove(&player_id) {
                        track.slot.retire();
                        track.teardown_media("Video player released.", &emit);
                    }
                }
                WorkerMsg::SetFrameServer { player_id, enabled } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        track.set_frame_server(enabled);
                    }
                }
                WorkerMsg::FrameAvailable {
                    player_id,
                    generation,
                } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        track.on_frame_available(generation);
                    }
                }
                WorkerMsg::MediaOpened {
                    player_id,
                    generation,
                } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        track.on_opened(generation, now, &emit);
                    }
                }
                WorkerMsg::MediaEnded {
                    player_id,
                    generation,
                } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        track.on_ended(generation, now, &emit);
                    }
                }
                WorkerMsg::MediaFailed {
                    player_id,
                    generation,
                    reason,
                } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        track.on_failed(generation, reason, &emit);
                    }
                }
                WorkerMsg::StateChanged {
                    player_id,
                    generation,
                } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        track.on_state_changed(generation, now, &emit);
                    }
                }
                WorkerMsg::SeekCompleted {
                    player_id,
                    generation,
                } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        if track.generation == generation && track.prepared {
                            track.emit_progress(&emit);
                            if track.frame_server_wanted {
                                track.capture_and_publish_frame();
                            }
                            track.slot.clear_seeking();
                        }
                    }
                }
                WorkerMsg::SizeChanged {
                    player_id,
                    generation,
                } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        if track.generation == generation {
                            track.emit_size_if_known(&emit);
                        }
                    }
                }
                WorkerMsg::DurationChanged {
                    player_id,
                    generation,
                } => {
                    if let Some(track) = tracks.get_mut(&player_id) {
                        if track.generation == generation && track.prepared {
                            track.emit_progress(&emit);
                        }
                    }
                }
            }
        }

        let tick_now = Instant::now();
        for track in tracks.values_mut() {
            if track.load_deadline.is_some_and(|d| tick_now >= d) {
                let generation = track.generation;
                track.on_failed(
                    generation,
                    "Timed out waiting for video to load.".to_owned(),
                    &emit,
                );
            }
            if track.next_tick.is_some_and(|t| tick_now >= t) {
                if track.prepared && track.playing {
                    track.emit_progress(&emit);
                    track.next_tick = Some(tick_now + PROGRESS_INTERVAL);
                } else {
                    track.next_tick = None;
                }
            }
        }
    }

    let noop = |_: VideoPlayerEvent| {};
    for (_, mut track) in tracks.drain() {
        track.slot.retire();
        track.teardown_media("VideoPlayer module disposed.", &noop);
    }
}

// --- Public VideoPlayerModule ---

struct WorkerHandle {
    tx: Sender<WorkerMsg>,
    live: Arc<AtomicBool>,
    thread_id: ThreadId,
    join: Option<JoinHandle<()>>,
}

pub struct VideoPlayerModule {
    roots: AppRoots,
    media_backend: Arc<dyn MediaBackend>,
    thumbnail_backend: Arc<dyn ThumbnailBackend>,
    listeners: Arc<ListenerRegistry>,
    slots: Mutex<HashMap<i64, Arc<PlayerFrameSlot>>>,
    retired: AtomicBool,
    worker: Mutex<Option<WorkerHandle>>,
}

impl Default for VideoPlayerModule {
    fn default() -> Self {
        Self::with_backends(
            AppRoots::from_app_directories(AppDirectories::current()),
            Arc::new(WinRtMediaBackend),
            Arc::new(MfThumbnailBackend),
        )
    }
}

impl VideoPlayerModule {
    fn with_backends(
        roots: AppRoots,
        media_backend: Arc<dyn MediaBackend>,
        thumbnail_backend: Arc<dyn ThumbnailBackend>,
    ) -> Self {
        Self {
            roots,
            media_backend,
            thumbnail_backend,
            listeners: Arc::new(ListenerRegistry::new()),
            slots: Mutex::new(HashMap::new()),
            retired: AtomicBool::new(false),
            worker: Mutex::new(None),
        }
    }

    #[allow(dead_code)]
    pub(crate) fn attach_frame_consumer(
        &self,
        player_id: i64,
        on_frame: Option<FrameReadyCallback>,
    ) -> Result<Subscription, ModuleError> {
        let slot = self
            .slots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&player_id)
            .cloned()
            .ok_or_else(|| ModuleError::new("E_NOT_FOUND", "Unknown video player handle."))?;
        slot.attach_consumer(on_frame)
    }

    #[allow(dead_code)]
    pub(crate) fn latest_frame(
        &self,
        player_id: i64,
        after_seq: u64,
    ) -> Option<Arc<VideoFrameBuffer>> {
        self.slots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&player_id)
            .cloned()?
            .latest_frame(after_seq)
    }

    fn ensure_worker(&self) -> Result<Sender<WorkerMsg>, ModuleError> {
        if self.retired.load(Ordering::Acquire) {
            return Err(ModuleError::new(
                "E_CANCELLED",
                "VideoPlayer module has been disposed.",
            ));
        }
        let mut guard = self.worker.lock().unwrap_or_else(|e| e.into_inner());
        if self.retired.load(Ordering::Acquire) {
            return Err(ModuleError::new(
                "E_CANCELLED",
                "VideoPlayer module has been disposed.",
            ));
        }
        if let Some(handle) = guard.as_ref() {
            return Ok(handle.tx.clone());
        }
        let (tx, rx) = mpsc::channel();
        let live = Arc::new(AtomicBool::new(true));
        let backend = self.media_backend.clone();
        let listeners = self.listeners.clone();
        let worker_tx = tx.clone();
        let worker_live = live.clone();
        let join = thread::Builder::new()
            .name("BakeVideoPlayer".into())
            .spawn(move || run_worker(rx, worker_tx, backend, listeners, worker_live))
            .map_err(|e| ModuleError::new("E_FAILED", format!("VideoPlayer worker failed: {e}")))?;
        let thread_id = join.thread().id();
        *guard = Some(WorkerHandle {
            tx: tx.clone(),
            live,
            thread_id,
            join: Some(join),
        });
        Ok(tx)
    }

    fn post_if_running(&self, msg: WorkerMsg) {
        if self.retired.load(Ordering::Acquire) {
            return;
        }
        let tx = self
            .worker
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|h| h.tx.clone());
        if let Some(tx) = tx {
            let _ = tx.send(msg);
        }
    }

    pub fn release_resources(&self) {
        self.retired.store(true, Ordering::Release);
        self.listeners.clear();
        let retired_slots: Vec<(i64, Arc<PlayerFrameSlot>)> = self
            .slots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .drain()
            .collect();
        for (id, slot) in retired_slots {
            slot.retire();
            unregister_active_slot(id);
        }
        let handle = self.worker.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(mut handle) = handle {
            handle.live.store(false, Ordering::Release);
            let _ = handle.tx.send(WorkerMsg::Quit);
            if handle.thread_id != thread::current().id() {
                if let Some(join) = handle.join.take() {
                    let _ = join.join();
                }
            }
        }
    }
}

impl Drop for VideoPlayerModule {
    fn drop(&mut self) {
        self.release_resources();
    }
}

impl VideoPlayerSpec for VideoPlayerModule {
    fn create(&self) -> Result<i64, ModuleError> {
        let tx = self.ensure_worker()?;
        let id = NEXT_PLAYER_ID.fetch_add(1, Ordering::Relaxed);
        let slot = Arc::new(PlayerFrameSlot::new(id, tx.clone()));
        self.slots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, slot.clone());
        register_active_slot(id, &slot);
        if tx
            .send(WorkerMsg::Create {
                player_id: id,
                slot: slot.clone(),
            })
            .is_err()
        {
            self.slots
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .remove(&id);
            slot.retire();
            unregister_active_slot(id);
            return Err(ModuleError::new("E_FAILED", "VideoPlayer worker stopped."));
        }
        Ok(id)
    }

    fn load(&self, player_id: i64, uri: String) -> Result<(), ModuleError> {
        if self.retired.load(Ordering::Acquire) {
            return Err(ModuleError::new(
                "E_CANCELLED",
                "VideoPlayer module has been disposed.",
            ));
        }
        let source = match validate_video_source(&uri, &self.roots) {
            Ok(source) => source,
            Err(err) => {
                if let Some(slot) = self
                    .slots
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .get(&player_id)
                    .cloned()
                {
                    slot.mark_invalidated();
                }
                self.post_if_running(WorkerMsg::LoadInvalid { player_id });
                return Err(err);
            }
        };
        if let Some(slot) = self
            .slots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&player_id)
            .cloned()
        {
            slot.begin_load();
        }
        let tx = self.ensure_worker()?;
        let (reply_tx, reply_rx) = mpsc::channel();
        tx.send(WorkerMsg::Load {
            player_id,
            raw_uri: uri,
            source,
            reply: reply_tx,
        })
        .map_err(|_| ModuleError::new("E_FAILED", "VideoPlayer worker stopped."))?;
        reply_rx.recv().map_err(|_| {
            ModuleError::new("E_CANCELLED", "Video load canceled before completion.")
        })?
    }

    fn clear(&self, player_id: i64) -> Result<(), ModuleError> {
        if let Some(slot) = self
            .slots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&player_id)
            .cloned()
        {
            slot.mark_invalidated();
        }
        self.post_if_running(WorkerMsg::Clear { player_id });
        Ok(())
    }

    fn play(&self, player_id: i64) -> Result<(), ModuleError> {
        if let Some(slot) = self
            .slots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&player_id)
            .cloned()
        {
            slot.set_playing(true);
        }
        self.post_if_running(WorkerMsg::Play { player_id });
        Ok(())
    }

    fn pause(&self, player_id: i64) -> Result<(), ModuleError> {
        if let Some(slot) = self
            .slots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&player_id)
            .cloned()
        {
            slot.set_playing(false);
        }
        self.post_if_running(WorkerMsg::Pause { player_id });
        Ok(())
    }

    fn seek(&self, player_id: i64, seconds: f64) -> Result<(), ModuleError> {
        if seconds.is_finite() {
            if let Some(slot) = self
                .slots
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .get(&player_id)
                .cloned()
            {
                slot.mark_seeking(Instant::now());
            }
        }
        self.post_if_running(WorkerMsg::Seek { player_id, seconds });
        Ok(())
    }

    fn configure(&self, player_id: i64, options: VideoPlaybackOptions) -> Result<(), ModuleError> {
        self.post_if_running(WorkerMsg::Configure { player_id, options });
        Ok(())
    }

    fn release(&self, player_id: i64) -> Result<(), ModuleError> {
        if let Some(slot) = self
            .slots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&player_id)
        {
            slot.retire();
        }
        unregister_active_slot(player_id);
        self.post_if_running(WorkerMsg::Release { player_id });
        Ok(())
    }

    fn thumbnail(
        &self,
        uri: String,
        time_sec: f64,
        max_edge: i64,
    ) -> Result<VideoThumbnailResult, ModuleError> {
        if self.retired.load(Ordering::Acquire) {
            return Err(ModuleError::new(
                "E_CANCELLED",
                "VideoPlayer module has been disposed.",
            ));
        }
        if !time_sec.is_finite() || time_sec < 0.0 {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "VideoPlayer.thumbnail: timeSec must be finite and non-negative.",
            ));
        }
        let source = validate_video_source(&uri, &self.roots)?;
        let clamped_edge = clamp_thumbnail_edge(max_edge);
        let time_100ns = secs_to_timespan(time_sec).Duration;

        let decoded = self.thumbnail_backend.extract_frame(&source, time_sec)?;
        let oriented = rotate_rgba_clockwise(decoded.frame, decoded.rotation);
        let (target_w, target_h) =
            fit_thumbnail_bounds(oriented.width, oriented.height, clamped_edge);
        let scaled = downscale_rgba(oriented, target_w, target_h);
        let jpeg = self
            .thumbnail_backend
            .encode_jpeg(&scaled, THUMBNAIL_JPEG_QUALITY)?;

        let out_dir = self.roots.cache.join("video-thumbnails");
        let out_file = out_dir.join(thumbnail_cache_key(
            source.winrt_uri(),
            time_100ns,
            clamped_edge,
        ));
        write_bytes_atomically(&out_file, &jpeg)?;
        let clean_out = PathBuf::from(strip_verbatim_prefix(&out_file));
        let out_uri = file_address(&clean_out).map_err(|why| {
            ModuleError::new(
                "E_FAILED",
                format!("VideoPlayer.thumbnail: invalid output path ({why})."),
            )
        })?;
        Ok(VideoThumbnailResult {
            uri: out_uri,
            width: i64::from(scaled.width),
            height: i64::from(scaled.height),
        })
    }

    fn on_event(
        &self,
        emit: Box<dyn Fn(VideoPlayerEvent) + Send + Sync>,
    ) -> Result<Subscription, ModuleError> {
        if self.retired.load(Ordering::Acquire) {
            return Ok(Box::new(|| {}));
        }
        let token = self.listeners.add(emit);
        let listeners = self.listeners.clone();
        Ok(Box::new(move || {
            listeners.remove(token);
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    struct TempAppRoots {
        base: PathBuf,
        roots: AppRoots,
    }

    impl TempAppRoots {
        fn new(label: &str) -> Self {
            let nonce = NEXT_TEMP_NONCE.fetch_add(1, Ordering::Relaxed);
            let base = std::env::temp_dir().join(format!(
                "bake-video-player-{label}-{}-{nonce}",
                std::process::id()
            ));
            let roots = AppRoots {
                documents: base.join("Documents"),
                cache: base.join("Cache"),
                temporary: base.join("Temp"),
            };
            fs::create_dir_all(&roots.documents).unwrap();
            fs::create_dir_all(&roots.cache).unwrap();
            fs::create_dir_all(&roots.temporary).unwrap();
            Self { base, roots }
        }
    }

    impl Drop for TempAppRoots {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.base);
        }
    }

    #[derive(Clone)]
    struct FakeMediaLog {
        opens: Arc<AtomicUsize>,
        plays: Arc<AtomicUsize>,
        pauses: Arc<AtomicUsize>,
        closes: Arc<AtomicUsize>,
        seeks: Arc<Mutex<Vec<f64>>>,
        muted: Arc<Mutex<Vec<bool>>>,
        volumes: Arc<Mutex<Vec<f64>>>,
        rates: Arc<Mutex<Vec<f64>>>,
        last_tx: Arc<Mutex<Option<(i64, u64, Sender<WorkerMsg>)>>>,
        auto_open: Arc<AtomicBool>,
        duration: Arc<Mutex<f64>>,
        position: Arc<Mutex<f64>>,
        size: Arc<Mutex<(u32, u32)>>,
        state: Arc<Mutex<NativePlaybackState>>,
        initial_frame_servers: Arc<Mutex<Vec<bool>>>,
        frame_server_toggles: Arc<Mutex<Vec<bool>>>,
        frame_captures: Arc<AtomicUsize>,
        next_frame: Arc<Mutex<Option<(u32, u32, Vec<u8>)>>>,
    }

    impl FakeMediaLog {
        fn new(auto_open: bool) -> Self {
            Self {
                opens: Arc::new(AtomicUsize::new(0)),
                plays: Arc::new(AtomicUsize::new(0)),
                pauses: Arc::new(AtomicUsize::new(0)),
                closes: Arc::new(AtomicUsize::new(0)),
                seeks: Arc::new(Mutex::new(Vec::new())),
                muted: Arc::new(Mutex::new(Vec::new())),
                volumes: Arc::new(Mutex::new(Vec::new())),
                rates: Arc::new(Mutex::new(Vec::new())),
                last_tx: Arc::new(Mutex::new(None)),
                auto_open: Arc::new(AtomicBool::new(auto_open)),
                duration: Arc::new(Mutex::new(12.5)),
                position: Arc::new(Mutex::new(0.0)),
                size: Arc::new(Mutex::new((1920, 1080))),
                state: Arc::new(Mutex::new(NativePlaybackState::Paused)),
                initial_frame_servers: Arc::new(Mutex::new(Vec::new())),
                frame_server_toggles: Arc::new(Mutex::new(Vec::new())),
                frame_captures: Arc::new(AtomicUsize::new(0)),
                next_frame: Arc::new(Mutex::new(None)),
            }
        }
    }

    struct FakeMediaInstance {
        log: FakeMediaLog,
        frame_server_enabled: bool,
        closed: bool,
    }

    impl MediaInstance for FakeMediaInstance {
        fn play(&mut self) -> Result<(), String> {
            self.log.plays.fetch_add(1, Ordering::SeqCst);
            *self.log.state.lock().unwrap() = NativePlaybackState::Playing;
            Ok(())
        }
        fn pause(&mut self) -> Result<(), String> {
            self.log.pauses.fetch_add(1, Ordering::SeqCst);
            *self.log.state.lock().unwrap() = NativePlaybackState::Paused;
            Ok(())
        }
        fn seek(&mut self, seconds: f64) -> Result<(), String> {
            self.log.seeks.lock().unwrap().push(seconds);
            *self.log.position.lock().unwrap() = seconds;
            Ok(())
        }
        fn set_muted(&mut self, muted: bool) -> Result<(), String> {
            self.log.muted.lock().unwrap().push(muted);
            Ok(())
        }
        fn set_volume(&mut self, volume: f64) -> Result<(), String> {
            self.log.volumes.lock().unwrap().push(volume);
            Ok(())
        }
        fn set_rate(&mut self, rate: f64) -> Result<(), String> {
            self.log.rates.lock().unwrap().push(rate);
            Ok(())
        }
        fn position_secs(&self) -> Result<f64, String> {
            Ok(*self.log.position.lock().unwrap())
        }
        fn duration_secs(&self) -> Result<f64, String> {
            Ok(*self.log.duration.lock().unwrap())
        }
        fn playback_state(&self) -> Result<NativePlaybackState, String> {
            Ok(*self.log.state.lock().unwrap())
        }
        fn natural_video_size(&self) -> Result<(u32, u32), String> {
            Ok(*self.log.size.lock().unwrap())
        }
        fn set_frame_server_enabled(&mut self, enabled: bool) -> Result<(), String> {
            self.frame_server_enabled = enabled;
            self.log.frame_server_toggles.lock().unwrap().push(enabled);
            Ok(())
        }
        fn capture_bgra_frame(&mut self) -> Result<Option<(u32, u32, Vec<u8>)>, String> {
            if !self.frame_server_enabled {
                return Ok(None);
            }
            self.log.frame_captures.fetch_add(1, Ordering::SeqCst);
            Ok(self.log.next_frame.lock().unwrap().clone())
        }
        fn close(&mut self) {
            if !self.closed {
                self.closed = true;
                self.log.closes.fetch_add(1, Ordering::SeqCst);
            }
        }
    }

    impl MediaBackend for FakeMediaLog {
        fn open(
            &self,
            _source: &ValidatedVideoSource,
            player_id: i64,
            generation: u64,
            tx: Sender<WorkerMsg>,
            _frame_pending: Arc<AtomicBool>,
            initial_frame_server: bool,
        ) -> Result<Box<dyn MediaInstance>, ModuleError> {
            self.opens.fetch_add(1, Ordering::SeqCst);
            self.initial_frame_servers
                .lock()
                .unwrap()
                .push(initial_frame_server);
            *self.last_tx.lock().unwrap() = Some((player_id, generation, tx.clone()));
            if self.auto_open.load(Ordering::SeqCst) {
                let _ = tx.send(WorkerMsg::MediaOpened {
                    player_id,
                    generation,
                });
            }
            Ok(Box::new(FakeMediaInstance {
                log: self.clone(),
                frame_server_enabled: initial_frame_server,
                closed: false,
            }))
        }
    }

    struct FakeThumbnailer {
        frame: DecodedFrame,
        calls: Arc<AtomicUsize>,
    }

    impl ThumbnailBackend for FakeThumbnailer {
        fn extract_frame(
            &self,
            _source: &ValidatedVideoSource,
            _time_sec: f64,
        ) -> Result<DecodedFrame, ModuleError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            Ok(self.frame.clone())
        }

        fn encode_jpeg(&self, frame: &RgbaFrame, _quality: f32) -> Result<Vec<u8>, ModuleError> {
            let mut out = vec![0xFF, 0xD8, 0xFF, 0xE0];
            out.extend_from_slice(&frame.width.to_le_bytes());
            out.extend_from_slice(&frame.height.to_le_bytes());
            out.extend_from_slice(&[0xFF, 0xD9]);
            Ok(out)
        }
    }

    fn wait_for_event(
        rx: &Receiver<VideoPlayerEvent>,
        pred: impl Fn(&VideoPlayerEvent) -> bool,
    ) -> VideoPlayerEvent {
        let deadline = Instant::now() + Duration::from_secs(3);
        let mut seen = Vec::new();
        loop {
            let ev = rx
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .unwrap_or_else(|e| panic!("timed out waiting for event ({e}); seen: {seen:?}"));
            if pred(&ev) {
                return ev;
            }
            seen.push(ev);
        }
    }

    #[test]
    fn validates_http_and_app_directory_files_only() {
        let temp = TempAppRoots::new("uri");
        let inside = temp.roots.cache.join("clip.mp4");
        fs::write(&inside, b"fake").unwrap();
        let outside = std::env::temp_dir().join(format!(
            "bake-video-outside-{}-{}.mp4",
            std::process::id(),
            NEXT_TEMP_NONCE.fetch_add(1, Ordering::Relaxed)
        ));
        fs::write(&outside, b"fake").unwrap();

        assert!(matches!(
            validate_video_source("https://cdn.example.com/a/b.mp4?token=1", &temp.roots),
            Ok(ValidatedVideoSource::Http(_))
        ));
        assert!(matches!(
            validate_video_source("http://127.0.0.1:8080/video.mp4", &temp.roots),
            Ok(ValidatedVideoSource::Http(_))
        ));

        let inside_uri = file_address(&inside).unwrap();
        assert!(matches!(
            validate_video_source(&inside_uri, &temp.roots),
            Ok(ValidatedVideoSource::LocalFile { .. })
        ));

        let outside_uri = file_address(&outside).unwrap();
        assert!(validate_video_source(&outside_uri, &temp.roots).is_err());
        assert!(validate_video_source("https://user:pass@example.com/v.mp4", &temp.roots).is_err());
        assert!(validate_video_source("https:///no-host.mp4", &temp.roots).is_err());
        assert!(validate_video_source("content://media/external/video/1", &temp.roots).is_err());
        assert!(validate_video_source("javascript:alert(1)", &temp.roots).is_err());
        assert!(validate_video_source("file://other-host/share/v.mp4", &temp.roots).is_err());
        assert!(validate_video_source("", &temp.roots).is_err());

        let _ = fs::remove_file(&outside);
    }

    #[test]
    fn posters_exclude_padding_and_skip_earlier_samples() {
        let frame = RgbaFrame {
            width: 3,
            height: 3,
            pixels: (0..36).collect(),
        };
        let ptr = frame.pixels.as_ptr();
        let cropped = visible_frame(frame, Some((2u64 << 32) | 2));
        let result = downscale_rgba(rotate_rgba_clockwise(cropped, VideoRotation::Deg0), 2, 2);
        assert_eq!(result.pixels.as_ptr(), ptr);
        assert_eq!((result.width, result.height), (2, 2));
        assert_eq!(
            result.pixels,
            [0, 1, 2, 3, 4, 5, 6, 7, 12, 13, 14, 15, 16, 17, 18, 19]
        );
        assert!(before_request(0, 10, 10));
        assert!(!before_request(10, 10, 10));
        assert!(!before_request(10, 10, 19));
        assert!(before_request(10, 0, 11));
    }

    #[test]
    fn rgb32_stride_rotation_and_thumbnail_bounds() {
        // 2x3 bottom-up BGRA (negative stride = -8), verify R/B swap + row inversion + 90 deg CW.
        let mut raw = Vec::new();
        // Bottom row (y=2): blue=(10,20,30), red=(40,50,60) -> BGRA
        raw.extend_from_slice(&[30, 20, 10, 0, 60, 50, 40, 0]);
        // Middle row (y=1)
        raw.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0, 0]);
        // Top row (y=0): R=200,G=100,B=50 -> BGRA=[50,100,200,0]
        raw.extend_from_slice(&[50, 100, 200, 0, 1, 2, 3, 0]);

        let frame =
            unsafe { copy_rgb32_to_rgba(raw.as_ptr(), 2, 3, -8, false, Some(raw.len())) }.unwrap();
        assert_eq!((frame.width, frame.height), (2, 3));
        assert_eq!(&frame.pixels[0..4], &[200, 100, 50, 255]); // top-left pixel
        assert_eq!(&frame.pixels[16..20], &[10, 20, 30, 255]); // bottom-left pixel

        let rotated = rotate_rgba_clockwise(frame, VideoRotation::Deg90);
        assert_eq!((rotated.width, rotated.height), (3, 2));
        // Original top-left (0,0) -> rotated (sh - 1 - 0, 0) = (2, 0)
        assert_eq!(&rotated.pixels[8..12], &[200, 100, 50, 255]);
        // Original bottom-left (0,2) -> rotated (0, 0)
        assert_eq!(&rotated.pixels[0..4], &[10, 20, 30, 255]);

        assert_eq!(fit_thumbnail_bounds(1920, 1080, 480), (480, 270));
        assert_eq!(fit_thumbnail_bounds(200, 100, 480), (200, 100)); // never upscales
        assert_eq!(clamp_thumbnail_edge(4), 16);
        assert_eq!(clamp_thumbnail_edge(9999), 2048);
    }

    #[test]
    fn playback_lifecycle_options_looping_and_stale_guards() {
        let temp = TempAppRoots::new("lifecycle");
        let media_log = FakeMediaLog::new(true);
        let thumb_calls = Arc::new(AtomicUsize::new(0));
        let module = VideoPlayerModule::with_backends(
            temp.roots.clone(),
            Arc::new(media_log.clone()),
            Arc::new(FakeThumbnailer {
                frame: DecodedFrame {
                    frame: RgbaFrame {
                        width: 4,
                        height: 2,
                        pixels: vec![255; 4 * 2 * 4],
                    },
                    rotation: VideoRotation::Deg0,
                },
                calls: thumb_calls,
            }),
        );

        let (tx, rx) = mpsc::channel();
        let sub = module
            .on_event(Box::new(move |ev| {
                let _ = tx.send(ev);
            }))
            .unwrap();

        let id1 = module.create().unwrap();
        let id2 = module.create().unwrap();
        assert!(id1 > 0 && id2 > id1);

        // Configure before load: options persist and apply when media opens.
        module
            .configure(
                id1,
                VideoPlaybackOptions {
                    muted: Some(true),
                    looping: Some(false),
                    volume: Some(0.4),
                    playbackRate: Some(1.5),
                    preservesPitch: Some(true),
                },
            )
            .unwrap();

        module
            .load(id1, "https://example.com/demo.mp4".into())
            .unwrap();

        let opened = wait_for_event(&rx, |e| {
            e.playerId == id1
                && matches!(e.kind, VideoPlayerEventKind::Status)
                && e.status.as_deref() == Some("readyToPlay")
        });
        assert_eq!(opened.playerId, id1);
        assert_eq!(media_log.plays.load(Ordering::SeqCst), 0); // never auto-plays!
        assert_eq!(media_log.muted.lock().unwrap().last().copied(), Some(true));
        assert_eq!(media_log.volumes.lock().unwrap().last().copied(), Some(0.4));
        assert_eq!(media_log.rates.lock().unwrap().last().copied(), Some(1.5));

        module.play(id1).unwrap();
        wait_for_event(&rx, |e| {
            e.playerId == id1
                && matches!(e.kind, VideoPlayerEventKind::Playing)
                && e.active == Some(true)
        });

        module.seek(id1, 5.0).unwrap();
        wait_for_event(&rx, |e| {
            e.playerId == id1
                && matches!(e.kind, VideoPlayerEventKind::Progress)
                && e.currentTime == Some(5.0)
        });

        // Inject a stale generation failure — must be ignored!
        let (pid, cur_gen, worker_tx) = media_log.last_tx.lock().unwrap().clone().unwrap();
        assert_eq!(pid, id1);
        worker_tx
            .send(WorkerMsg::MediaFailed {
                player_id: id1,
                generation: cur_gen.wrapping_sub(1),
                reason: "stale".into(),
            })
            .unwrap();

        // With looping=true, MediaEnded seeks to 0 and keeps playing without emitting Ended.
        module
            .configure(
                id1,
                VideoPlaybackOptions {
                    muted: None,
                    looping: Some(true),
                    volume: None,
                    playbackRate: None,
                    preservesPitch: None,
                },
            )
            .unwrap();
        let plays_before_loop = media_log.plays.load(Ordering::SeqCst);
        worker_tx
            .send(WorkerMsg::MediaEnded {
                player_id: id1,
                generation: cur_gen,
            })
            .unwrap();
        let loop_deadline = Instant::now() + Duration::from_secs(2);
        while media_log.plays.load(Ordering::SeqCst) == plays_before_loop
            && Instant::now() < loop_deadline
        {
            thread::sleep(Duration::from_millis(5));
        }
        assert!(media_log.plays.load(Ordering::SeqCst) > plays_before_loop);
        assert_eq!(media_log.seeks.lock().unwrap().last().copied(), Some(0.0));

        // Disable looping -> MediaEnded emits Ended and stops playing.
        module
            .configure(
                id1,
                VideoPlaybackOptions {
                    muted: None,
                    looping: Some(false),
                    volume: None,
                    playbackRate: None,
                    preservesPitch: None,
                },
            )
            .unwrap();
        worker_tx
            .send(WorkerMsg::MediaEnded {
                player_id: id1,
                generation: cur_gen,
            })
            .unwrap();
        wait_for_event(&rx, |e| {
            e.playerId == id1 && matches!(e.kind, VideoPlayerEventKind::Ended)
        });

        // Replaying after end seeks to 0.0 before starting.
        module.play(id1).unwrap();
        wait_for_event(&rx, |e| {
            e.playerId == id1
                && matches!(e.kind, VideoPlayerEventKind::Playing)
                && e.active == Some(true)
        });
        assert_eq!(media_log.seeks.lock().unwrap().last().copied(), Some(0.0));

        // Invalid URI clears previous source and returns E_ARGUMENT.
        let err = module.load(id1, "ftp://bad/file.mp4".into()).unwrap_err();
        assert_eq!(err.code, "E_ARGUMENT");
        wait_for_event(&rx, |e| {
            e.playerId == id1
                && matches!(e.kind, VideoPlayerEventKind::Status)
                && e.status.as_deref() == Some("error")
        });

        module.release(id1).unwrap();
        module.release(id2).unwrap();
        sub();
        module.release_resources();
        assert!(media_log.closes.load(Ordering::SeqCst) >= 1);
    }

    #[test]
    fn clear_cancels_inflight_load_and_thumbnail_uses_no_player() {
        let temp = TempAppRoots::new("cancel-thumb");
        let clip = temp.roots.documents.join("sample.mp4");
        fs::write(&clip, b"video").unwrap();
        let clip_uri = file_address(&clip).unwrap();

        let media_log = FakeMediaLog::new(false); // manual open so load blocks
        let thumb_calls = Arc::new(AtomicUsize::new(0));
        let module = Arc::new(VideoPlayerModule::with_backends(
            temp.roots.clone(),
            Arc::new(media_log.clone()),
            Arc::new(FakeThumbnailer {
                frame: DecodedFrame {
                    frame: RgbaFrame {
                        width: 640,
                        height: 360,
                        pixels: vec![128; 640 * 360 * 4],
                    },
                    rotation: VideoRotation::Deg90,
                },
                calls: thumb_calls.clone(),
            }),
        ));

        // Thumbnail extracts oriented + scaled poster into cache without creating any MediaPlayer.
        let thumb = module.thumbnail(clip_uri.clone(), 1.5, 320).unwrap();
        assert_eq!(media_log.opens.load(Ordering::SeqCst), 0);
        assert_eq!(thumb_calls.load(Ordering::SeqCst), 1);
        // 640x360 rotated 90 deg -> 360x640 -> fit maxEdge 320 -> 180x320.
        assert_eq!((thumb.width, thumb.height), (180, 320));
        let saved_path = PathBuf::from(&*file_path(&thumb.uri).unwrap());
        assert!(saved_path.starts_with(temp.roots.cache.join("video-thumbnails")));
        assert!(saved_path.is_file());

        // Rejects invalid timeSec.
        assert!(module.thumbnail(clip_uri.clone(), -1.0, 320).is_err());
        assert!(module.thumbnail(clip_uri.clone(), f64::NAN, 320).is_err());

        // In-flight load settles with E_CANCELLED when cleared.
        let id = module.create().unwrap();
        let m2 = module.clone();
        let uri_clone = clip_uri.clone();
        let loader = thread::spawn(move || m2.load(id, uri_clone));
        let deadline = Instant::now() + Duration::from_secs(2);
        while media_log.opens.load(Ordering::SeqCst) == 0 && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        module.clear(id).unwrap();
        let load_res = loader.join().unwrap();
        assert_eq!(load_res.unwrap_err().code, "E_CANCELLED");

        // Unsubscribing an older listener does not remove a newer subscriber.
        let (tx2, rx2) = mpsc::channel();
        let sub1 = module.on_event(Box::new(|_| {})).unwrap();
        let sub2 = module
            .on_event(Box::new(move |e| {
                let _ = tx2.send(e);
            }))
            .unwrap();
        sub1();
        module.clear(id).unwrap();
        wait_for_event(&rx2, |e| {
            e.playerId == id
                && matches!(e.kind, VideoPlayerEventKind::Status)
                && e.status.as_deref() == Some("idle")
        });
        sub2();
        module.release_resources();
    }

    #[test]
    fn frame_size_bounds_and_mapped_bgra_stride_copy() {
        assert_eq!(bounded_frame_size(0, 720), None);
        assert_eq!(bounded_frame_size(1280, 0), None);
        assert_eq!(bounded_frame_size(128, 72), Some((128, 72)));
        assert_eq!(bounded_frame_size(3840, 2160), Some((3840, 2160)));

        let (w8k, h8k) = bounded_frame_size(7680, 4320).unwrap();
        assert!(w8k <= MAX_FRAME_EDGE && h8k <= MAX_FRAME_EDGE);
        assert!(u64::from(w8k) * u64::from(h8k) <= MAX_FRAME_PIXELS);
        assert_eq!((w8k, h8k), (3840, 2160));

        let (wwide, hwide) = bounded_frame_size(8192, 100).unwrap();
        assert_eq!((wwide, hwide), (4096, 50));

        // 3x2 BGRA frame with padded RowPitch = 16 (row width = 12 bytes, 4 bytes padding/row)
        // and zero alpha bytes that must be normalized to opaque 255.
        let mut padded = vec![0xAAu8; 32];
        padded[0..12].copy_from_slice(&[1, 2, 3, 0, 4, 5, 6, 255, 7, 8, 9, 128]);
        padded[16..28].copy_from_slice(&[10, 11, 12, 255, 13, 14, 15, 0, 16, 17, 18, 255]);
        let tight = unsafe { copy_mapped_bgra(padded.as_ptr(), 3, 2, 16) }.unwrap();
        assert_eq!(tight.len(), 24);
        assert_eq!(&tight[0..12], &[1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255]);
        assert_eq!(
            &tight[12..24],
            &[10, 11, 12, 255, 13, 14, 15, 255, 16, 17, 18, 255]
        );

        // Rejects invalid pointers, strides, and out-of-bounds dimensions.
        assert!(unsafe { copy_mapped_bgra(std::ptr::null(), 2, 2, 8) }.is_err());
        assert!(unsafe { copy_mapped_bgra(padded.as_ptr(), 3, 2, 8) }.is_err());
        assert!(unsafe { copy_mapped_bgra(padded.as_ptr(), 0, 2, 8) }.is_err());
        assert!(
            unsafe { copy_mapped_bgra(padded.as_ptr(), MAX_FRAME_EDGE + 1, 1, 20_000) }.is_err()
        );
    }

    #[test]
    fn frame_delivery_lazy_enable_latest_frame_clear_and_weak_detach() {
        let temp = TempAppRoots::new("frames");
        let media_log = FakeMediaLog::new(true);
        let module = VideoPlayerModule::with_backends(
            temp.roots.clone(),
            Arc::new(media_log.clone()),
            Arc::new(FakeThumbnailer {
                frame: DecodedFrame {
                    frame: RgbaFrame {
                        width: 4,
                        height: 2,
                        pixels: vec![255; 32],
                    },
                    rotation: VideoRotation::Deg0,
                },
                calls: Arc::new(AtomicUsize::new(0)),
            }),
        );

        let id = module.create().unwrap();
        // No consumer attached: loading and playing must never touch frame server mode.
        module
            .load(id, "https://example.com/silent.mp4".into())
            .unwrap();
        module.play(id).unwrap();
        assert_eq!(
            *media_log.initial_frame_servers.lock().unwrap(),
            vec![false]
        );
        assert!(media_log.frame_server_toggles.lock().unwrap().is_empty());
        assert_eq!(media_log.frame_captures.load(Ordering::SeqCst), 0);
        assert!(latest_player_frame(id, 0).is_none());

        // Prepare synthetic 2x2 BGRA frame 1 and attach via process-local weak lookup.
        let frame1_bytes = vec![
            10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255,
        ];
        *media_log.next_frame.lock().unwrap() = Some((2, 2, frame1_bytes.clone()));

        let (wake_tx, wake_rx) = mpsc::channel();
        let wake_cb: FrameReadyCallback = Arc::new(move |pid, seq| {
            // Re-entrant read inside callback verifies notification runs outside the slot lock.
            let seen = latest_player_frame(pid, 0).map(|f| f.sequence);
            let _ = wake_tx.send((pid, seq, seen));
        });
        let detach1 = attach_player_frame_consumer(id, Some(wake_cb)).unwrap();

        let (pid, seq1, seen1) = wake_rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!((pid, seq1, seen1), (id, 1, Some(1)));
        assert_eq!(*media_log.frame_server_toggles.lock().unwrap(), vec![true]);
        let snap1 = latest_player_frame(id, 0).unwrap();
        assert_eq!((snap1.width, snap1.height, snap1.sequence), (2, 2, 1));
        assert_eq!(snap1.bgra, frame1_bytes);
        assert!(latest_player_frame(id, 1).is_none());

        // Deliver a second frame on current generation; stale generation must be ignored.
        let frame2_bytes = vec![200u8; 16];
        *media_log.next_frame.lock().unwrap() = Some((2, 2, frame2_bytes.clone()));
        let (_, cur_gen, worker_tx) = media_log.last_tx.lock().unwrap().clone().unwrap();
        worker_tx
            .send(WorkerMsg::FrameAvailable {
                player_id: id,
                generation: cur_gen.wrapping_sub(1),
            })
            .unwrap();
        worker_tx
            .send(WorkerMsg::FrameAvailable {
                player_id: id,
                generation: cur_gen,
            })
            .unwrap();
        let (_, seq2, _) = wake_rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(seq2, 2);
        let snap2 = latest_player_frame(id, 1).unwrap();
        assert_eq!(snap2.bgra, frame2_bytes);

        // Source replacement clears the old frame immediately and keeps frame server enabled on reopen.
        *media_log.next_frame.lock().unwrap() = None;
        module
            .load(id, "https://example.com/second.mp4".into())
            .unwrap();
        assert!(latest_player_frame(id, 0).is_none());
        assert_eq!(
            *media_log.initial_frame_servers.lock().unwrap(),
            vec![false, true]
        );

        // New frame after source replacement advances sequence strictly past seq2.
        let frame3_bytes = vec![55u8; 16];
        *media_log.next_frame.lock().unwrap() = Some((2, 2, frame3_bytes.clone()));
        let (_, next_gen, worker_tx2) = media_log.last_tx.lock().unwrap().clone().unwrap();
        worker_tx2
            .send(WorkerMsg::FrameAvailable {
                player_id: id,
                generation: next_gen,
            })
            .unwrap();
        let (_, seq3, _) = wake_rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert!(seq3 > seq2);
        assert_eq!(latest_player_frame(id, seq2).unwrap().bgra, frame3_bytes);

        // Second consumer keeps frame server alive when first detaches; detaching last disables it.
        let detach2 = attach_player_frame_consumer(id, None).unwrap();
        detach1();
        assert!(latest_player_frame(id, 0).is_some());
        detach2();
        assert!(latest_player_frame(id, 0).is_none());
        let deadline = Instant::now() + Duration::from_secs(2);
        while media_log.frame_server_toggles.lock().unwrap().last() != Some(&false)
            && Instant::now() < deadline
        {
            thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(
            media_log.frame_server_toggles.lock().unwrap().last(),
            Some(&false)
        );

        // Releasing the player retires the weak slot; late attach fails and stale detach is a no-op.
        let stale_detach = attach_player_frame_consumer(id, None).unwrap();
        module.release(id).unwrap();
        assert!(latest_player_frame(id, 0).is_none());
        assert_eq!(
            attach_player_frame_consumer(id, None)
                .err()
                .expect("released player")
                .code,
            "E_NOT_FOUND"
        );
        stale_detach();
        module.release_resources();
    }

    #[test]
    fn surface_c_abi_name_and_payload_validation() {
        let name = unsafe { std::ffi::CStr::from_ptr(bake_surface_VideoPlayer_v1_name()) };
        assert_eq!(name.to_str().unwrap(), "VideoSurface");

        // Null / empty / malformed / out-of-range payloads all return null safely.
        assert!(unsafe { bake_surface_VideoPlayer_v1_open(std::ptr::null(), 0) }.is_null());
        assert!(unsafe { bake_surface_VideoPlayer_v1_open(std::ptr::null(), 8) }.is_null());
        for bad in [
            b"".as_slice(),
            b"\xff\xfe",
            b"not json",
            b"[]",
            b"{}",
            br#"{"playerId":0}"#,
            br#"{"playerId":-5}"#,
            br#"{"playerId":1.5}"#,
            br#"{"playerId":"1"}"#,
            br#"{"playerId":999999,"contentFit":"stretch"}"#,
            br#"{"playerId":999999,"contentFit":42}"#,
            br#"{"playerId":999999,"contentFit":"contain"}"#,
        ] {
            let ptr = if bad.is_empty() {
                b"x".as_ptr()
            } else {
                bad.as_ptr()
            };
            assert!(
                unsafe { bake_surface_VideoPlayer_v1_open(ptr, bad.len()) }.is_null(),
                "expected null for payload {:?}",
                String::from_utf8_lossy(bad)
            );
        }

        assert_eq!(
            unsafe {
                bake_surface_VideoPlayer_v1_read(
                    std::ptr::null_mut(),
                    0,
                    std::ptr::null_mut(),
                    None,
                )
            },
            0
        );
        unsafe { bake_surface_VideoPlayer_v1_close(std::ptr::null_mut()) };
    }

    #[test]
    fn surface_c_abi_read_flags_emit_dedup_clear_and_lifecycle() {
        struct EmitCapture {
            calls: usize,
            last_seq: u64,
            last_size: (u32, u32),
            last_bytes: Vec<u8>,
        }

        unsafe extern "C" fn record_frame(
            ctx: *mut c_void,
            sequence: u64,
            width: u32,
            height: u32,
            bgra: *const u8,
            length: usize,
        ) {
            let cap = unsafe { &mut *ctx.cast::<EmitCapture>() };
            cap.calls += 1;
            cap.last_seq = sequence;
            cap.last_size = (width, height);
            cap.last_bytes = unsafe { std::slice::from_raw_parts(bgra, length) }.to_vec();
        }

        let temp = TempAppRoots::new("surface-abi");
        let media_log = FakeMediaLog::new(false); // manual open to inspect loading state
        let module = Arc::new(VideoPlayerModule::with_backends(
            temp.roots.clone(),
            Arc::new(media_log.clone()),
            Arc::new(FakeThumbnailer {
                frame: DecodedFrame {
                    frame: RgbaFrame {
                        width: 4,
                        height: 2,
                        pixels: vec![255; 32],
                    },
                    rotation: VideoRotation::Deg0,
                },
                calls: Arc::new(AtomicUsize::new(0)),
            }),
        ));

        let id = module.create().unwrap();
        let payload = format!(r#"{{"playerId":{id},"contentFit":"cover","nativeControls":true}}"#);
        let h1 = unsafe { bake_surface_VideoPlayer_v1_open(payload.as_ptr(), payload.len()) };
        assert!(!h1.is_null());

        let mut cap = EmitCapture {
            calls: 0,
            last_seq: 0,
            last_size: (0, 0),
            last_bytes: Vec::new(),
        };
        let cap_ptr = (&mut cap as *mut EmitCapture).cast::<c_void>();

        // 1. Blank player: CLEAR only, bit 0 (vsync) MUST be 0 (no busy repaint).
        let flags = unsafe { bake_surface_VideoPlayer_v1_read(h1, 0, cap_ptr, Some(record_frame)) };
        assert_eq!(flags, SURFACE_FLAG_CLEAR);
        assert_eq!(cap.calls, 0);

        // 2. Load in flight: SCHEDULE_VSYNC | CLEAR.
        let m_load = module.clone();
        let loader = thread::spawn(move || m_load.load(id, "https://example.com/clip.mp4".into()));
        let deadline = Instant::now() + Duration::from_secs(2);
        while media_log.opens.load(Ordering::SeqCst) == 0 && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        let flags_loading =
            unsafe { bake_surface_VideoPlayer_v1_read(h1, 0, cap_ptr, Some(record_frame)) };
        assert_eq!(
            flags_loading,
            SURFACE_FLAG_SCHEDULE_VSYNC | SURFACE_FLAG_CLEAR
        );
        assert_eq!(cap.calls, 0);

        // 3. Open completes with an opaque 2x2 BGRA frame (paused): emits once and stops vsync.
        let frame1 = vec![
            10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255,
        ];
        *media_log.next_frame.lock().unwrap() = Some((2, 2, frame1.clone()));
        let (_, cur_gen, worker_tx) = media_log.last_tx.lock().unwrap().clone().unwrap();
        worker_tx
            .send(WorkerMsg::MediaOpened {
                player_id: id,
                generation: cur_gen,
            })
            .unwrap();
        loader.join().unwrap().unwrap();

        let flags_first =
            unsafe { bake_surface_VideoPlayer_v1_read(h1, 0, cap_ptr, Some(record_frame)) };
        assert_eq!(flags_first, 0);
        assert_eq!(cap.calls, 1);
        assert_eq!(cap.last_seq, 1);
        assert_eq!(cap.last_size, (2, 2));
        assert_eq!(cap.last_bytes, frame1);

        // 4. Re-reading same sequence while paused: no emit, no clear, no vsync.
        let flags_same =
            unsafe { bake_surface_VideoPlayer_v1_read(h1, 1, cap_ptr, Some(record_frame)) };
        assert_eq!(flags_same, 0);
        assert_eq!(cap.calls, 1);

        // 5. Seeking while paused schedules vsync while keeping old image; post-seek frame stops vsync.
        let frame2 = vec![200u8, 100, 50, 255].repeat(4);
        *media_log.next_frame.lock().unwrap() = Some((2, 2, frame2.clone()));
        module.seek(id, 4.0).unwrap();
        let flags_seeking =
            unsafe { bake_surface_VideoPlayer_v1_read(h1, 1, cap_ptr, Some(record_frame)) };
        assert_eq!(flags_seeking, SURFACE_FLAG_SCHEDULE_VSYNC);
        assert_eq!(cap.calls, 1);

        worker_tx
            .send(WorkerMsg::SeekCompleted {
                player_id: id,
                generation: cur_gen,
            })
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(2);
        while latest_player_frame(id, 1).is_none() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(5));
        }
        let flags_after_seek =
            unsafe { bake_surface_VideoPlayer_v1_read(h1, 1, cap_ptr, Some(record_frame)) };
        assert_eq!(flags_after_seek, 0);
        assert_eq!(cap.calls, 2);
        assert_eq!(cap.last_seq, 2);
        assert_eq!(cap.last_bytes, frame2);

        // 6. Playing schedules vsync; pausing stops vsync immediately.
        module.play(id).unwrap();
        let flags_playing =
            unsafe { bake_surface_VideoPlayer_v1_read(h1, 2, cap_ptr, Some(record_frame)) };
        assert_eq!(flags_playing, SURFACE_FLAG_SCHEDULE_VSYNC);
        module.pause(id).unwrap();
        let flags_paused =
            unsafe { bake_surface_VideoPlayer_v1_read(h1, 2, cap_ptr, Some(record_frame)) };
        assert_eq!(flags_paused, 0);

        // 7. Two distinct open handles for same player: closing first leaves second alive.
        let payload2 = format!(r#"{{"playerId":{id},"contentFit":"fill"}}"#);
        let h2 = unsafe { bake_surface_VideoPlayer_v1_open(payload2.as_ptr(), payload2.len()) };
        assert!(!h2.is_null());
        assert_ne!(h1, h2);
        unsafe { bake_surface_VideoPlayer_v1_close(h1) };
        let flags_h2_keep =
            unsafe { bake_surface_VideoPlayer_v1_read(h2, 2, cap_ptr, Some(record_frame)) };
        assert_eq!(flags_h2_keep, 0);
        assert_eq!(cap.calls, 2);

        // 8. Clearing source sets CLEAR flag without vsync and emits nothing.
        module.clear(id).unwrap();
        let flags_cleared =
            unsafe { bake_surface_VideoPlayer_v1_read(h2, 2, cap_ptr, Some(record_frame)) };
        assert_eq!(flags_cleared, SURFACE_FLAG_CLEAR);
        assert_eq!(cap.calls, 2);

        // 9. Releasing player sets CLEAR flag without vsync; reopen returns null; close is clean.
        module.release(id).unwrap();
        let flags_released =
            unsafe { bake_surface_VideoPlayer_v1_read(h2, 2, cap_ptr, Some(record_frame)) };
        assert_eq!(flags_released, SURFACE_FLAG_CLEAR);
        assert!(
            unsafe { bake_surface_VideoPlayer_v1_open(payload2.as_ptr(), payload2.len()) }
                .is_null()
        );
        unsafe { bake_surface_VideoPlayer_v1_close(h2) };
        module.release_resources();
    }
}
