// PhotoEditor on Windows: WinRT Graphics.Imaging (WIC-backed) EXIF-normalized decode and
// JPEG/PNG encode, ordered RGBA pixel transforms, immutable independent handles, and exclusive
// cache-dir file output. Spec: PhotoEditor.native.ts next to this file.
use crate::photo_editor_spec::*;
use bake_runtime::app_directories::AppDirectories;
use bake_runtime::file_address::{file_path, is_file_address};
use bake_runtime::modules::ModuleError;
use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use windows::{
    Foundation::{PropertyType, PropertyValue},
    Graphics::Imaging::{
        BitmapAlphaMode, BitmapDecoder, BitmapEncoder, BitmapInterpolationMode, BitmapPixelFormat,
        BitmapPropertySet, BitmapTransform, BitmapTypedValue, ColorManagementMode,
        ExifOrientationMode,
    },
    Storage::Streams::{DataReader, DataWriter, InMemoryRandomAccessStream},
    Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize},
    core::{HSTRING, Result as WinResult},
};

const MAX_ROTATED_DIMENSION: u32 = 32_768;

#[derive(Clone, Debug, PartialEq, Eq)]
struct RgbaImage {
    width: u32,
    height: u32,
    /// Row-major top-down RGBA8 pixels (straight alpha), length `width * height * 4`.
    pixels: Vec<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PhotoFormat {
    Jpeg,
    Png,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct CropRect {
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

#[link(name = "ole32")]
unsafe extern "system" {
    fn CoIncrementMTAUsage(cookie: *mut *mut std::ffi::c_void) -> i32;
}

/// Keeps the process-wide WinRT MTA alive across worker threads so `windows-core`'s process-static
/// activation factory cache (`FactoryCache`) is never invalidated by MTA teardown between calls.
fn ensure_winrt_mta() {
    static MTA_USAGE: OnceLock<usize> = OnceLock::new();
    let _ = MTA_USAGE.get_or_init(|| {
        let mut cookie: *mut std::ffi::c_void = std::ptr::null_mut();
        let hr = unsafe { CoIncrementMTAUsage(&mut cookie) };
        if hr < 0 {
            let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
        }
        cookie as usize
    });
}

fn validate_bound(value: Option<i64>, name: &str) -> Result<Option<u32>, ModuleError> {
    match value {
        None => Ok(None),
        Some(v) if v > 0 && v <= i32::MAX as i64 => Ok(Some(v as u32)),
        Some(v) => Err(ModuleError::new("E_ARGUMENT", format!("Invalid photo {name}: {v}"))),
    }
}

fn fit_within_bounds(
    width: u32,
    height: u32,
    max_width: Option<i64>,
    max_height: Option<i64>,
) -> Result<(u32, u32), ModuleError> {
    if width == 0 || height == 0 {
        return Err(ModuleError::new("E_ARGUMENT", format!("Invalid photo dimensions: {width}x{height}")));
    }
    let bound_w = validate_bound(max_width, "maxWidth")?;
    let bound_h = validate_bound(max_height, "maxHeight")?;
    let target_max_w = bound_w.map_or(width, |b| width.min(b));
    let target_max_h = bound_h.map_or(height, |b| height.min(b));
    if target_max_w == width && target_max_h == height {
        return Ok((width, height));
    }
    let scale = (target_max_w as f64 / width as f64)
        .min(target_max_h as f64 / height as f64)
        .min(1.0);
    if scale >= 1.0 {
        return Ok((width, height));
    }
    let out_w = ((width as f64 * scale).round() as u32).clamp(1, target_max_w);
    let out_h = ((height as f64 * scale).round() as u32).clamp(1, target_max_h);
    Ok((out_w, out_h))
}

fn resolve_crop(
    current_w: u32,
    current_h: u32,
    origin_x: Option<i64>,
    origin_y: Option<i64>,
    width: Option<i64>,
    height: Option<i64>,
) -> Result<CropRect, ModuleError> {
    let (Some(x), Some(y), Some(w), Some(h)) = (origin_x, origin_y, width, height) else {
        return Err(ModuleError::new("E_ARGUMENT", "Photo crop requires originX, originY, width, and height."));
    };
    if x < 0 || y < 0 || w <= 0 || h <= 0 {
        return Err(ModuleError::new("E_ARGUMENT", "Invalid photo crop bounds."));
    }
    let (cw, ch) = (i128::from(current_w), i128::from(current_h));
    if i128::from(x) > cw || i128::from(y) > ch || i128::from(w) > cw - i128::from(x) || i128::from(h) > ch - i128::from(y) {
        return Err(ModuleError::new("E_ARGUMENT", "Photo crop exceeds image dimensions."));
    }
    Ok(CropRect { x: x as u32, y: y as u32, width: w as u32, height: h as u32 })
}

fn resolve_rotation_degrees(degrees: Option<f64>) -> Result<f64, ModuleError> {
    let raw = degrees.ok_or_else(|| ModuleError::new("E_ARGUMENT", "Photo rotate requires degrees."))?;
    if !raw.is_finite() {
        return Err(ModuleError::new("E_ARGUMENT", format!("Invalid photo rotation: {raw}")));
    }
    let mut normalized = raw % 360.0;
    if normalized < 0.0 {
        normalized += 360.0;
    }
    if normalized == 360.0 || normalized == -0.0 {
        normalized = 0.0;
    }
    Ok(normalized)
}

fn rotated_bounding_size(width: u32, height: u32, degrees: f64) -> Result<(u32, u32), ModuleError> {
    let (out_w, out_h) = if degrees == 0.0 || degrees == 180.0 {
        (width, height)
    } else if degrees == 90.0 || degrees == 270.0 {
        (height, width)
    } else {
        let rad = degrees.to_radians();
        let c = rad.cos().abs();
        let s = rad.sin().abs();
        let rw = (width as f64 * c + height as f64 * s - 1e-9).ceil();
        let rh = (height as f64 * c + width as f64 * s - 1e-9).ceil();
        if !rw.is_finite() || !rh.is_finite() || rw > MAX_ROTATED_DIMENSION as f64 || rh > MAX_ROTATED_DIMENSION as f64 {
            return Err(ModuleError::new("E_ARGUMENT", "Rotated photo exceeds maximum dimensions."));
        }
        ((rw as u32).max(1), (rh as u32).max(1))
    };
    if out_w > MAX_ROTATED_DIMENSION || out_h > MAX_ROTATED_DIMENSION {
        return Err(ModuleError::new("E_ARGUMENT", "Rotated photo exceeds maximum dimensions."));
    }
    Ok((out_w, out_h))
}

fn resolve_output_format(format: &str) -> Result<PhotoFormat, ModuleError> {
    match format.trim().to_ascii_lowercase().as_str() {
        "jpeg" | "jpg" => Ok(PhotoFormat::Jpeg),
        "png" => Ok(PhotoFormat::Png),
        _ => Err(ModuleError::new("E_ARGUMENT", format!("Unsupported photo format: \"{format}\""))),
    }
}

fn validate_quality(quality: f64) -> Result<f64, ModuleError> {
    if !quality.is_finite() || !(0.0..=1.0).contains(&quality) {
        return Err(ModuleError::new("E_ARGUMENT", format!("Invalid photo quality: {quality}")));
    }
    Ok(quality)
}

fn resolve_local_file_uri(raw_uri: &str, reject_directory_slash: bool) -> Result<PathBuf, ModuleError> {
    if raw_uri.is_empty() || !is_file_address(raw_uri) {
        return Err(ModuleError::new("E_ARGUMENT", "Expected a local file URI."));
    }
    if reject_directory_slash && (raw_uri.ends_with('/') || raw_uri.ends_with('\\')) {
        return Err(ModuleError::new("E_ARGUMENT", "Output file URI must not name a directory."));
    }
    let path = file_path(raw_uri)
        .map_err(|why| ModuleError::new("E_ARGUMENT", format!("Invalid local file URI: {why}")))?;
    let pb = PathBuf::from(&*path);
    if reject_directory_slash && pb.file_name().is_none() {
        return Err(ModuleError::new("E_ARGUMENT", "Output file URI must name a file."));
    }
    Ok(pb)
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

fn resolve_canonical_with_missing_tail(path: &Path) -> io::Result<PathBuf> {
    let normalized = normalize_lexical(path);
    let mut missing = Vec::new();
    let mut cursor = normalized.as_path();
    while !cursor.exists() {
        let Some(name) = cursor.file_name() else {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "invalid path"));
        };
        missing.push(name.to_os_string());
        let Some(parent) = cursor.parent() else {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "invalid path"));
        };
        cursor = parent;
    }
    let mut canonical = fs::canonicalize(cursor)?;
    for segment in missing.into_iter().rev() {
        canonical.push(segment);
    }
    Ok(normalize_lexical(&canonical))
}

fn resolve_cache_output_path(raw_uri: &str, cache_dir: &Path) -> Result<(PathBuf, PathBuf), ModuleError> {
    let target = resolve_local_file_uri(raw_uri, true)?;
    fs::create_dir_all(cache_dir)
        .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.save: cannot access cache directory ({e}).")))?;
    let canonical_cache = fs::canonicalize(cache_dir)
        .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.save: cannot resolve cache directory ({e}).")))?;
    let resolved = resolve_canonical_with_missing_tail(&target)
        .map_err(|e| ModuleError::new("E_ARGUMENT", format!("PhotoEditor.save: invalid output path ({e}).")))?;
    if !resolved.starts_with(&canonical_cache) || resolved == canonical_cache {
        return Err(ModuleError::new("E_ARGUMENT", "PhotoEditor.save: output URI must stay inside the app cache directory."));
    }
    Ok((canonical_cache, resolved))
}

// --- Pure RGBA pixel operations ---

fn sample_bilinear_rgba(img: &RgbaImage, sx: f64, sy: f64, transparent_outside: bool) -> [u8; 4] {
    let w = img.width as i64;
    let h = img.height as i64;
    let x0 = sx.floor() as i64;
    let y0 = sy.floor() as i64;
    let fx = sx - x0 as f64;
    let fy = sy - y0 as f64;
    let weights = [
        (x0, y0, (1.0 - fx) * (1.0 - fy)),
        (x0 + 1, y0, fx * (1.0 - fy)),
        (x0, y0 + 1, (1.0 - fx) * fy),
        (x0 + 1, y0 + 1, fx * fy),
    ];
    let mut pr = 0.0;
    let mut pg = 0.0;
    let mut pb = 0.0;
    let mut pa = 0.0;
    for (x, y, weight) in weights {
        if weight <= 0.0 {
            continue;
        }
        let px = if transparent_outside {
            if x < 0 || y < 0 || x >= w || y >= h {
                [0u8; 4]
            } else {
                let off = ((y as usize) * (img.width as usize) + (x as usize)) * 4;
                [img.pixels[off], img.pixels[off + 1], img.pixels[off + 2], img.pixels[off + 3]]
            }
        } else {
            let cx = x.clamp(0, w - 1) as usize;
            let cy = y.clamp(0, h - 1) as usize;
            let off = (cy * (img.width as usize) + cx) * 4;
            [img.pixels[off], img.pixels[off + 1], img.pixels[off + 2], img.pixels[off + 3]]
        };
        let a = px[3] as f64 / 255.0;
        let wa = weight * a;
        pr += px[0] as f64 * wa;
        pg += px[1] as f64 * wa;
        pb += px[2] as f64 * wa;
        pa += wa;
    }
    if pa <= 1e-9 {
        return [0, 0, 0, 0];
    }
    let out_a = (pa * 255.0).round().clamp(0.0, 255.0) as u8;
    let out_r = (pr / pa).round().clamp(0.0, 255.0) as u8;
    let out_g = (pg / pa).round().clamp(0.0, 255.0) as u8;
    let out_b = (pb / pa).round().clamp(0.0, 255.0) as u8;
    [out_r, out_g, out_b, out_a]
}

fn resize_rgba(src: &RgbaImage, dst_w: u32, dst_h: u32) -> RgbaImage {
    if src.width == dst_w && src.height == dst_h {
        return src.clone();
    }
    let mut pixels = vec![0u8; (dst_w as usize) * (dst_h as usize) * 4];
    let scale_x = src.width as f64 / dst_w as f64;
    let scale_y = src.height as f64 / dst_h as f64;
    let use_box = scale_x >= 2.0 || scale_y >= 2.0;

    for dy in 0..dst_h {
        for dx in 0..dst_w {
            let rgba = if use_box {
                let x_start = (dx as f64 * scale_x).floor() as u32;
                let x_end = (((dx + 1) as f64 * scale_x).ceil() as u32).min(src.width).max(x_start + 1);
                let y_start = (dy as f64 * scale_y).floor() as u32;
                let y_end = (((dy + 1) as f64 * scale_y).ceil() as u32).min(src.height).max(y_start + 1);
                let (mut pr, mut pg, mut pb, mut pa, mut count) = (0.0, 0.0, 0.0, 0.0, 0.0);
                for sy in y_start..y_end {
                    let row = (sy as usize) * (src.width as usize);
                    for sx in x_start..x_end {
                        let off = (row + sx as usize) * 4;
                        let a = src.pixels[off + 3] as f64 / 255.0;
                        pr += src.pixels[off] as f64 * a;
                        pg += src.pixels[off + 1] as f64 * a;
                        pb += src.pixels[off + 2] as f64 * a;
                        pa += a;
                        count += 1.0;
                    }
                }
                if pa <= 1e-9 || count <= 0.0 {
                    [0, 0, 0, 0]
                } else {
                    [
                        (pr / pa).round().clamp(0.0, 255.0) as u8,
                        (pg / pa).round().clamp(0.0, 255.0) as u8,
                        (pb / pa).round().clamp(0.0, 255.0) as u8,
                        ((pa / count) * 255.0).round().clamp(0.0, 255.0) as u8,
                    ]
                }
            } else {
                let sx = (dx as f64 + 0.5) * scale_x - 0.5;
                let sy = (dy as f64 + 0.5) * scale_y - 0.5;
                sample_bilinear_rgba(src, sx, sy, false)
            };
            let dst_off = ((dy as usize) * (dst_w as usize) + (dx as usize)) * 4;
            pixels[dst_off..dst_off + 4].copy_from_slice(&rgba);
        }
    }
    RgbaImage { width: dst_w, height: dst_h, pixels }
}

fn crop_rgba(src: &RgbaImage, rect: CropRect) -> RgbaImage {
    let mut pixels = vec![0u8; (rect.width as usize) * (rect.height as usize) * 4];
    let src_stride = (src.width as usize) * 4;
    let dst_stride = (rect.width as usize) * 4;
    let x_bytes = (rect.x as usize) * 4;
    for row in 0..rect.height as usize {
        let src_start = ((rect.y as usize) + row) * src_stride + x_bytes;
        let dst_start = row * dst_stride;
        pixels[dst_start..dst_start + dst_stride].copy_from_slice(&src.pixels[src_start..src_start + dst_stride]);
    }
    RgbaImage { width: rect.width, height: rect.height, pixels }
}

fn flip_rgba(src: &RgbaImage, horizontal: bool) -> RgbaImage {
    let w = src.width as usize;
    let h = src.height as usize;
    let mut pixels = vec![0u8; w * h * 4];
    if horizontal {
        for y in 0..h {
            let row = y * w;
            for x in 0..w {
                let s = (row + x) * 4;
                let d = (row + (w - 1 - x)) * 4;
                pixels[d..d + 4].copy_from_slice(&src.pixels[s..s + 4]);
            }
        }
    } else {
        let stride = w * 4;
        for y in 0..h {
            let s = y * stride;
            let d = (h - 1 - y) * stride;
            pixels[d..d + stride].copy_from_slice(&src.pixels[s..s + stride]);
        }
    }
    RgbaImage { width: src.width, height: src.height, pixels }
}

fn rotate_rgba(src: &RgbaImage, degrees: f64) -> Result<RgbaImage, ModuleError> {
    if degrees == 0.0 {
        return Ok(src.clone());
    }
    let (out_w, out_h) = rotated_bounding_size(src.width, src.height, degrees)?;
    let sw = src.width as usize;
    let sh = src.height as usize;
    let dw = out_w as usize;
    let dh = out_h as usize;
    let mut pixels = vec![0u8; dw * dh * 4];

    if degrees == 90.0 {
        // 90° clockwise: (x, y) -> (sh - 1 - y, x)
        for y in 0..sh {
            for x in 0..sw {
                let s = (y * sw + x) * 4;
                let d = (x * dw + (sh - 1 - y)) * 4;
                pixels[d..d + 4].copy_from_slice(&src.pixels[s..s + 4]);
            }
        }
    } else if degrees == 180.0 {
        for y in 0..sh {
            for x in 0..sw {
                let s = (y * sw + x) * 4;
                let d = ((sh - 1 - y) * dw + (sw - 1 - x)) * 4;
                pixels[d..d + 4].copy_from_slice(&src.pixels[s..s + 4]);
            }
        }
    } else if degrees == 270.0 {
        // 90° counter-clockwise: (x, y) -> (y, sw - 1 - x)
        for y in 0..sh {
            for x in 0..sw {
                let s = (y * sw + x) * 4;
                let d = ((sw - 1 - x) * dw + y) * 4;
                pixels[d..d + 4].copy_from_slice(&src.pixels[s..s + 4]);
            }
        }
    } else {
        // Inverse-rotate destination pixel center by -degrees to sample source.
        let rad = degrees.to_radians();
        let cos_a = rad.cos();
        let sin_a = rad.sin();
        let src_cx = src.width as f64 * 0.5;
        let src_cy = src.height as f64 * 0.5;
        let dst_cx = out_w as f64 * 0.5;
        let dst_cy = out_h as f64 * 0.5;
        for dy in 0..out_h {
            let ry = dy as f64 + 0.5 - dst_cy;
            for dx in 0..out_w {
                let rx = dx as f64 + 0.5 - dst_cx;
                let sx = rx * cos_a + ry * sin_a + src_cx - 0.5;
                let sy = -rx * sin_a + ry * cos_a + src_cy - 0.5;
                let rgba = sample_bilinear_rgba(src, sx, sy, true);
                let d = ((dy as usize) * dw + (dx as usize)) * 4;
                pixels[d..d + 4].copy_from_slice(&rgba);
            }
        }
    }
    Ok(RgbaImage { width: out_w, height: out_h, pixels })
}

fn apply_edit(current: Arc<RgbaImage>, edit: &PhotoEdit) -> Result<Arc<RgbaImage>, ModuleError> {
    match edit.kind {
        PhotoEditKind::Resize => {
            if edit.width.is_none() && edit.height.is_none() {
                return Err(ModuleError::new("E_ARGUMENT", "Photo resize requires width or height."));
            }
            let (w, h) = fit_within_bounds(current.width, current.height, edit.width, edit.height)?;
            if w == current.width && h == current.height {
                Ok(current)
            } else {
                Ok(Arc::new(resize_rgba(&current, w, h)))
            }
        }
        PhotoEditKind::Crop => {
            let rect = resolve_crop(
                current.width,
                current.height,
                edit.originX,
                edit.originY,
                edit.width,
                edit.height,
            )?;
            if rect.x == 0 && rect.y == 0 && rect.width == current.width && rect.height == current.height {
                Ok(current)
            } else {
                Ok(Arc::new(crop_rgba(&current, rect)))
            }
        }
        PhotoEditKind::Horizontal => Ok(Arc::new(flip_rgba(&current, true))),
        PhotoEditKind::Vertical => Ok(Arc::new(flip_rgba(&current, false))),
        PhotoEditKind::Rotate => {
            let deg = resolve_rotation_degrees(edit.degrees)?;
            if deg == 0.0 {
                Ok(current)
            } else {
                Ok(Arc::new(rotate_rgba(&current, deg)?))
            }
        }
    }
}

// --- WinRT Graphics.Imaging codec backend ---

trait PhotoCodec: Send + Sync + 'static {
    fn decode(&self, path: &Path, max_width: Option<i64>, max_height: Option<i64>) -> Result<RgbaImage, ModuleError>;
    fn encode(&self, image: &RgbaImage, format: PhotoFormat, quality: f64) -> Result<Vec<u8>, ModuleError>;
}

struct WinRtPhotoCodec;

impl WinRtPhotoCodec {
    fn stream_from_bytes(bytes: &[u8]) -> WinResult<InMemoryRandomAccessStream> {
        let stream = InMemoryRandomAccessStream::new()?;
        let writer = DataWriter::CreateDataWriter(&stream)?;
        writer.WriteBytes(bytes)?;
        writer.StoreAsync()?.join()?;
        writer.FlushAsync()?.join()?;
        let _ = writer.DetachStream()?;
        stream.Seek(0)?;
        Ok(stream)
    }

    fn read_all_stream(stream: &InMemoryRandomAccessStream) -> WinResult<Vec<u8>> {
        let size = stream.Size()?;
        let len = u32::try_from(size)
            .map_err(|_| windows::core::Error::from(windows::core::HRESULT(0x8007000E_u32 as i32)))?;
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

    fn decode_winrt(bytes: &[u8], max_width: Option<i64>, max_height: Option<i64>) -> Result<RgbaImage, ModuleError> {
        ensure_winrt_mta();
        let stream = Self::stream_from_bytes(bytes)
            .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.render: stream error ({e}).")))?;
        let decoder = BitmapDecoder::CreateAsync(&stream)
            .and_then(|op| op.join())
            .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.render: cannot decode image ({e}).")))?;
        let raw_w = decoder
            .PixelWidth()
            .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.render: {e}")))?;
        let raw_h = decoder
            .PixelHeight()
            .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.render: {e}")))?;
        let oriented_w = decoder
            .OrientedPixelWidth()
            .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.render: {e}")))?;
        let oriented_h = decoder
            .OrientedPixelHeight()
            .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.render: {e}")))?;

        let (target_w, target_h) = fit_within_bounds(oriented_w, oriented_h, max_width, max_height)?;
        let transform = BitmapTransform::new()
            .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.render: {e}")))?;
        if target_w < oriented_w || target_h < oriented_h {
            // BitmapTransform scaling executes in unrotated storage coordinates before EXIF orientation.
            let axes_swapped = raw_w == oriented_h && raw_h == oriented_w && raw_w != raw_h;
            let (scaled_w, scaled_h) = if axes_swapped { (target_h, target_w) } else { (target_w, target_h) };
            transform
                .SetScaledWidth(scaled_w)
                .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.render: {e}")))?;
            transform
                .SetScaledHeight(scaled_h)
                .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.render: {e}")))?;
            transform
                .SetInterpolationMode(BitmapInterpolationMode::Fant)
                .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.render: {e}")))?;
        }

        let provider = decoder
            .GetPixelDataTransformedAsync(
                BitmapPixelFormat::Rgba8,
                BitmapAlphaMode::Straight,
                &transform,
                ExifOrientationMode::RespectExifOrientation,
                ColorManagementMode::ColorManageToSRgb,
            )
            .and_then(|op| op.join())
            .or_else(|_| {
                decoder
                    .GetPixelDataTransformedAsync(
                        BitmapPixelFormat::Rgba8,
                        BitmapAlphaMode::Straight,
                        &transform,
                        ExifOrientationMode::RespectExifOrientation,
                        ColorManagementMode::DoNotColorManage,
                    )
                    .and_then(|op| op.join())
            })
            .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.render: pixel decode failed ({e}).")))?;
        let data = provider
            .DetachPixelData()
            .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.render: pixel read failed ({e}).")))?;
        let pixels = data.to_vec();
        let expected = (target_w as usize)
            .checked_mul(target_h as usize)
            .and_then(|n| n.checked_mul(4))
            .ok_or_else(|| ModuleError::new("E_FAILED", "PhotoEditor.render: pixel buffer overflow."))?;
        if pixels.len() != expected {
            return Err(ModuleError::new(
                "E_FAILED",
                format!("PhotoEditor.render: decoded byte count {} does not match {}x{}.", pixels.len(), target_w, target_h),
            ));
        }
        Ok(RgbaImage { width: target_w, height: target_h, pixels })
    }

    fn encode_winrt(image: &RgbaImage, format: PhotoFormat, quality: f64) -> WinResult<Vec<u8>> {
        ensure_winrt_mta();
        let stream = InMemoryRandomAccessStream::new()?;
        let encoder = match format {
            PhotoFormat::Jpeg => {
                let props = BitmapPropertySet::new()?;
                let value = PropertyValue::CreateSingle(quality as f32)?;
                let typed = BitmapTypedValue::Create(&value, PropertyType::Single)?;
                props.Insert(&HSTRING::from("ImageQuality"), &typed)?;
                BitmapEncoder::CreateWithEncodingOptionsAsync(
                    BitmapEncoder::JpegEncoderId()?,
                    &stream,
                    &props,
                )?.join()?
            }
            PhotoFormat::Png => {
                BitmapEncoder::CreateAsync(BitmapEncoder::PngEncoderId()?, &stream)?.join()?
            }
        };

        match format {
            PhotoFormat::Jpeg => {
                // JPEG has no alpha channel; flatten semi-transparent pixels over black matching Apple CGImage.
                let opaque = if image.pixels.chunks_exact(4).all(|px| px[3] == 255) {
                    None
                } else {
                    let mut buf = Vec::with_capacity(image.pixels.len());
                    for px in image.pixels.chunks_exact(4) {
                        let a = u16::from(px[3]);
                        buf.push(((u16::from(px[0]) * a + 127) / 255) as u8);
                        buf.push(((u16::from(px[1]) * a + 127) / 255) as u8);
                        buf.push(((u16::from(px[2]) * a + 127) / 255) as u8);
                        buf.push(255);
                    }
                    Some(buf)
                };
                let slice = opaque.as_deref().unwrap_or(&image.pixels);
                encoder.SetPixelData(
                    BitmapPixelFormat::Rgba8,
                    BitmapAlphaMode::Ignore,
                    image.width,
                    image.height,
                    96.0,
                    96.0,
                    slice,
                )?;
            }
            PhotoFormat::Png => {
                encoder.SetPixelData(
                    BitmapPixelFormat::Rgba8,
                    BitmapAlphaMode::Straight,
                    image.width,
                    image.height,
                    96.0,
                    96.0,
                    &image.pixels,
                )?;
            }
        }
        encoder.FlushAsync()?.join()?;
        Self::read_all_stream(&stream)
    }
}

impl PhotoCodec for WinRtPhotoCodec {
    fn decode(&self, path: &Path, max_width: Option<i64>, max_height: Option<i64>) -> Result<RgbaImage, ModuleError> {
        let bytes = fs::read(path).map_err(|e| {
            let code = if e.kind() == io::ErrorKind::NotFound { "E_NOT_FOUND" } else { "E_FAILED" };
            ModuleError::new(code, format!("PhotoEditor.render: cannot read file ({e})."))
        })?;
        Self::decode_winrt(&bytes, max_width, max_height)
    }

    fn encode(&self, image: &RgbaImage, format: PhotoFormat, quality: f64) -> Result<Vec<u8>, ModuleError> {
        Self::encode_winrt(image, format, quality)
            .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.save: encoding failed ({e}).")))
    }
}

// --- Module state and PhotoEditorSpec implementation ---

struct RetainedState {
    images: HashMap<String, Arc<RgbaImage>>,
    next_id: u64,
    release_generation: u64,
}

pub struct PhotoEditorModule {
    cache_dir: PathBuf,
    codec: Arc<dyn PhotoCodec>,
    state: Mutex<RetainedState>,
}

impl Default for PhotoEditorModule {
    fn default() -> Self {
        Self::with_cache_dir(AppDirectories::current().cache.clone())
    }
}

impl PhotoEditorModule {
    pub fn with_cache_dir(cache_dir: PathBuf) -> Self {
        Self::with_codec(cache_dir, Arc::new(WinRtPhotoCodec))
    }

    fn with_codec(cache_dir: PathBuf, codec: Arc<dyn PhotoCodec>) -> Self {
        Self {
            cache_dir,
            codec,
            state: Mutex::new(RetainedState {
                images: HashMap::new(),
                next_id: 1,
                release_generation: 0,
            }),
        }
    }

    fn get_retained(&self, handle: &str) -> Result<Arc<RgbaImage>, ModuleError> {
        self.state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .images
            .get(handle)
            .cloned()
            .ok_or_else(|| ModuleError::new("E_NOT_FOUND", "Unknown photo handle."))
    }

    pub fn release_resources(&self) {
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        guard.release_generation += 1;
        guard.images.clear();
    }
}

impl Drop for PhotoEditorModule {
    fn drop(&mut self) {
        self.release_resources();
    }
}

impl PhotoEditorSpec for PhotoEditorModule {
    fn render(&self, source: PhotoSource, edits: Vec<PhotoEdit>) -> Result<PhotoPixels, ModuleError> {
        if source.uri.is_some() == source.handle.is_some() {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "PhotoEditor.render: expected exactly one of uri or handle.",
            ));
        }
        validate_bound(source.maxWidth, "maxWidth")?;
        validate_bound(source.maxHeight, "maxHeight")?;

        let start_generation = self
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .release_generation;

        let mut image = if let Some(uri) = source.uri.as_deref() {
            let path = resolve_local_file_uri(uri, false)?;
            if !path.exists() {
                return Err(ModuleError::new("E_NOT_FOUND", "PhotoEditor.render: file does not exist."));
            }
            if !path.is_file() {
                return Err(ModuleError::new("E_ARGUMENT", "PhotoEditor.render: URI does not name a file."));
            }
            let leading_resize = if source.maxWidth.is_none()
                && source.maxHeight.is_none()
                && edits.first().is_some_and(|e| e.kind == PhotoEditKind::Resize)
            {
                edits.first()
            } else {
                None
            };
            let (decode_w, decode_h) = if let Some(first) = leading_resize {
                if first.width.is_none() && first.height.is_none() {
                    return Err(ModuleError::new("E_ARGUMENT", "Photo resize requires width or height."));
                }
                validate_bound(first.width, "width")?;
                validate_bound(first.height, "height")?;
                (first.width, first.height)
            } else {
                (source.maxWidth, source.maxHeight)
            };
            let decoded = self.codec.decode(&path, decode_w, decode_h)?;
            // Enforce source bounds defensively even if a custom codec returned larger dimensions.
            let (fit_w, fit_h) = fit_within_bounds(decoded.width, decoded.height, source.maxWidth, source.maxHeight)?;
            if fit_w != decoded.width || fit_h != decoded.height {
                Arc::new(resize_rgba(&decoded, fit_w, fit_h))
            } else {
                Arc::new(decoded)
            }
        } else {
            let existing = self.get_retained(source.handle.as_deref().unwrap_or_default())?;
            let (fit_w, fit_h) = fit_within_bounds(existing.width, existing.height, source.maxWidth, source.maxHeight)?;
            if fit_w != existing.width || fit_h != existing.height {
                Arc::new(resize_rgba(&existing, fit_w, fit_h))
            } else {
                existing
            }
        };

        for edit in &edits {
            image = apply_edit(image, edit)?;
        }

        let width = i64::from(image.width);
        let height = i64::from(image.height);
        let handle = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if guard.release_generation != start_generation {
                return Err(ModuleError::new("E_FAILED", "PhotoEditor.render: module resources were released."));
            }
            let id = format!("photo-{}", guard.next_id);
            guard.next_id += 1;
            guard.images.insert(id.clone(), image);
            id
        };
        Ok(PhotoPixels { handle, width, height })
    }

    fn save(&self, handle: String, output: PhotoOutput) -> Result<(), ModuleError> {
        let format = resolve_output_format(&output.format)?;
        let quality = validate_quality(output.quality)?;
        let (canonical_cache, dest) = resolve_cache_output_path(&output.uri, &self.cache_dir)?;
        let image = self.get_retained(&handle)?;
        let encoded = self.codec.encode(&image, format, quality)?;
        if encoded.is_empty() {
            return Err(ModuleError::new("E_FAILED", "PhotoEditor.save: encoded output is empty."));
        }

        let parent = dest
            .parent()
            .ok_or_else(|| ModuleError::new("E_ARGUMENT", "PhotoEditor.save: invalid output directory."))?;
        fs::create_dir_all(parent)
            .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.save: cannot create directory ({e}).")))?;
        let canonical_parent = fs::canonicalize(parent)
            .map_err(|e| ModuleError::new("E_FAILED", format!("PhotoEditor.save: cannot verify output directory ({e}).")))?;
        if !canonical_parent.starts_with(&canonical_cache) {
            return Err(ModuleError::new("E_ARGUMENT", "PhotoEditor.save: output directory escaped cache directory."));
        }

        let mut file = OpenOptions::new().write(true).create_new(true).open(&dest).map_err(|e| {
            if e.kind() == io::ErrorKind::AlreadyExists {
                ModuleError::new("E_FAILED", "PhotoEditor.save: output file already exists.")
            } else {
                ModuleError::new("E_FAILED", format!("PhotoEditor.save: cannot create output file ({e})."))
            }
        })?;
        if let Err(e) = file.write_all(&encoded).and_then(|()| file.flush()) {
            drop(file);
            let _ = fs::remove_file(&dest);
            return Err(ModuleError::new("E_FAILED", format!("PhotoEditor.save: write failed ({e}).")));
        }
        Ok(())
    }

    fn release(&self, handle: String) -> Result<(), ModuleError> {
        self.state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .images
            .remove(&handle);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_runtime::file_address::file_address;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_workspace(tag: &str) -> (PathBuf, PathBuf, PathBuf) {
        static SEQ: AtomicUsize = AtomicUsize::new(1);
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        let root = std::env::temp_dir().join(format!(
            "bakenative-photo-test-{tag}-{}-{stamp}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let cache = root.join("cache");
        let outside = root.join("outside");
        fs::create_dir_all(&cache).unwrap();
        fs::create_dir_all(&outside).unwrap();
        (root, cache, outside)
    }

    /// 160x80 display-order fixture: top-left RED, top-right BLUE, bottom-left GREEN, bottom-right YELLOW.
    fn quadrant_image(width: u32, height: u32) -> RgbaImage {
        let mut pixels = vec![0u8; (width as usize) * (height as usize) * 4];
        let half_w = width / 2;
        let half_h = height / 2;
        for y in 0..height {
            for x in 0..width {
                let color = match (x < half_w, y < half_h) {
                    (true, true) => [255, 0, 0, 255],     // RED
                    (false, true) => [0, 0, 255, 255],    // BLUE
                    (true, false) => [0, 255, 0, 255],    // GREEN
                    (false, false) => [255, 255, 0, 255], // YELLOW
                };
                let off = ((y as usize) * (width as usize) + (x as usize)) * 4;
                pixels[off..off + 4].copy_from_slice(&color);
            }
        }
        RgbaImage { width, height, pixels }
    }

    /// Writes a real JPEG via WinRT BitmapEncoder, optionally tagging EXIF Orientation (1..=8).
    fn write_jpeg_fixture(path: &Path, image: &RgbaImage, exif_orientation: Option<u16>) {
        ensure_winrt_mta();
        let stream = InMemoryRandomAccessStream::new().unwrap();
        let encoder = BitmapEncoder::CreateAsync(BitmapEncoder::JpegEncoderId().unwrap(), &stream)
            .unwrap()
            .join()
            .unwrap();
        encoder
            .SetPixelData(
                BitmapPixelFormat::Rgba8,
                BitmapAlphaMode::Ignore,
                image.width,
                image.height,
                96.0,
                96.0,
                &image.pixels,
            )
            .unwrap();
        if let Some(orientation) = exif_orientation {
            let props = BitmapPropertySet::new().unwrap();
            let val = PropertyValue::CreateUInt16(orientation).unwrap();
            let typed = BitmapTypedValue::Create(&val, PropertyType::UInt16).unwrap();
            props.Insert(&HSTRING::from("System.Photo.Orientation"), &typed).unwrap();
            encoder.BitmapProperties().unwrap().SetPropertiesAsync(&props).unwrap().join().unwrap();
        }
        encoder.FlushAsync().unwrap().join().unwrap();
        let bytes = WinRtPhotoCodec::read_all_stream(&stream).unwrap();
        fs::write(path, bytes).unwrap();
    }

    fn color_mask(img: &RgbaImage, x: u32, y: u32) -> [bool; 3] {
        let off = ((y as usize) * (img.width as usize) + (x as usize)) * 4;
        [img.pixels[off] > 128, img.pixels[off + 1] > 128, img.pixels[off + 2] > 128]
    }

    #[test]
    fn exif_orientation_6_normalizes_before_single_axis_fit_and_crop() {
        let (root, cache, outside) = temp_workspace("exif6");
        let src_path = outside.join("camera photo.jpg");
        write_jpeg_fixture(&src_path, &quadrant_image(160, 80), Some(6));

        let editor = PhotoEditorModule::with_cache_dir(cache.clone());
        let photo = editor
            .render(
                PhotoSource {
                    uri: Some(file_address(&src_path).unwrap()),
                    handle: None,
                    maxWidth: Some(32),
                    maxHeight: None,
                },
                vec![],
            )
            .unwrap();
        assert_eq!((photo.width, photo.height), (32, 64));

        let top_left = editor
            .render(
                PhotoSource { uri: None, handle: Some(photo.handle.clone()), maxWidth: None, maxHeight: None },
                vec![PhotoEdit {
                    kind: PhotoEditKind::Crop,
                    originX: Some(0),
                    originY: Some(0),
                    width: Some(16),
                    height: Some(32),
                    degrees: None,
                }],
            )
            .unwrap();
        let crop_path = cache.join("crop.jpg");
        editor
            .save(
                top_left.handle.clone(),
                PhotoOutput { uri: file_address(&crop_path).unwrap(), format: "jpeg".into(), quality: 0.9 },
            )
            .unwrap();
        let crop_img = WinRtPhotoCodec.decode(&crop_path, None, None).unwrap();
        assert_eq!((crop_img.width, crop_img.height), (16, 32));
        // Raw 160x80 rotated 90° CW puts bottom-left GREEN at display top-left.
        assert_eq!(color_mask(&crop_img, 8, 16), [false, true, false]);

        let orig_path = cache.join("orig.png");
        editor
            .save(
                photo.handle.clone(),
                PhotoOutput { uri: file_address(&orig_path).unwrap(), format: "png".into(), quality: 1.0 },
            )
            .unwrap();
        let orig_img = WinRtPhotoCodec.decode(&orig_path, None, None).unwrap();
        assert_eq!(color_mask(&orig_img, 24, 48), [false, false, true]);

        editor.release_resources();
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn ordered_transforms_independent_handles_and_release_resources() {
        let (root, cache, outside) = temp_workspace("ordered");
        let src_path = outside.join("fixture.jpg");
        write_jpeg_fixture(&src_path, &quadrant_image(160, 80), None);

        let editor = PhotoEditorModule::with_cache_dir(cache.clone());
        let source = editor
            .render(
                PhotoSource {
                    uri: Some(file_address(&src_path).unwrap()),
                    handle: None,
                    maxWidth: None,
                    maxHeight: Some(400),
                },
                vec![],
            )
            .unwrap();
        assert_eq!((source.width, source.height), (160, 80));

        let result = editor
            .render(
                PhotoSource { uri: None, handle: Some(source.handle.clone()), maxWidth: None, maxHeight: None },
                vec![
                    PhotoEdit { kind: PhotoEditKind::Horizontal, width: None, height: None, originX: None, originY: None, degrees: None },
                    PhotoEdit { kind: PhotoEditKind::Crop, width: Some(80), height: Some(80), originX: Some(0), originY: Some(0), degrees: None },
                    PhotoEdit { kind: PhotoEditKind::Vertical, width: None, height: None, originX: None, originY: None, degrees: None },
                    PhotoEdit { kind: PhotoEditKind::Rotate, width: None, height: None, originX: None, originY: None, degrees: Some(90.0) },
                    PhotoEdit { kind: PhotoEditKind::Resize, width: Some(40), height: Some(60), originX: None, originY: None, degrees: None },
                ],
            )
            .unwrap();
        assert_ne!(source.handle, result.handle);
        assert_eq!((result.width, result.height), (40, 40));

        // Original handle remains intact; repeated release is safe.
        let orig_out = cache.join("original.png");
        editor
            .save(
                source.handle.clone(),
                PhotoOutput { uri: file_address(&orig_out).unwrap(), format: "png".into(), quality: 1.0 },
            )
            .unwrap();
        let orig_img = WinRtPhotoCodec.decode(&orig_out, None, None).unwrap();
        assert_eq!(color_mask(&orig_img, 20, 20), [true, false, false]);

        editor.release(source.handle.clone()).unwrap();
        editor.release(source.handle.clone()).unwrap();
        let err = editor
            .render(
                PhotoSource { uri: None, handle: Some(source.handle), maxWidth: None, maxHeight: None },
                vec![],
            )
            .unwrap_err();
        assert_eq!(err.code, "E_NOT_FOUND");

        let edited_out = cache.join("nested").join("edited.png");
        editor
            .save(
                result.handle.clone(),
                PhotoOutput { uri: file_address(&edited_out).unwrap(), format: "png".into(), quality: 0.9 },
            )
            .unwrap();
        let edited_img = WinRtPhotoCodec.decode(&edited_out, None, None).unwrap();
        assert_eq!((edited_img.width, edited_img.height), (40, 40));
        assert_eq!(color_mask(&edited_img, 10, 20), [false, false, true]);
        assert_eq!(color_mask(&edited_img, 30, 20), [true, true, false]);

        editor.release_resources();
        let after = editor
            .save(
                result.handle,
                PhotoOutput { uri: file_address(&cache.join("after.png")).unwrap(), format: "png".into(), quality: 1.0 },
            )
            .unwrap_err();
        assert_eq!(after.code, "E_NOT_FOUND");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn resize_never_enlarges_and_negative_rotation_swaps_axes() {
        let (root, cache, outside) = temp_workspace("negrot");
        let src_path = outside.join("fixture.jpg");
        write_jpeg_fixture(&src_path, &quadrant_image(160, 80), None);

        let editor = PhotoEditorModule::with_cache_dir(cache.clone());
        let small = editor
            .render(
                PhotoSource { uri: Some(file_address(&src_path).unwrap()), handle: None, maxWidth: None, maxHeight: None },
                vec![
                    PhotoEdit { kind: PhotoEditKind::Resize, width: None, height: Some(20), originX: None, originY: None, degrees: None },
                    PhotoEdit { kind: PhotoEditKind::Rotate, width: None, height: None, originX: None, originY: None, degrees: Some(-90.0) },
                    PhotoEdit { kind: PhotoEditKind::Resize, width: Some(400), height: None, originX: None, originY: None, degrees: None },
                ],
            )
            .unwrap();
        assert_eq!((small.width, small.height), (20, 40));
        let out_path = cache.join("small.png");
        editor
            .save(
                small.handle,
                PhotoOutput { uri: file_address(&out_path).unwrap(), format: "png".into(), quality: 1.0 },
            )
            .unwrap();
        let img = WinRtPhotoCodec.decode(&out_path, None, None).unwrap();
        assert_eq!(color_mask(&img, 5, 10), [false, false, true]);
        editor.release_resources();
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn concurrent_saves_are_exclusive_and_invalid_inputs_fail_closed() {
        let (root, cache, outside) = temp_workspace("exclusive");
        let src_path = outside.join("fixture.jpg");
        write_jpeg_fixture(&src_path, &quadrant_image(160, 80), None);
        let original_src_bytes = fs::read(&src_path).unwrap();

        let editor = Arc::new(PhotoEditorModule::with_cache_dir(cache.clone()));
        let photo = editor
            .render(
                PhotoSource { uri: Some(file_address(&src_path).unwrap()), handle: None, maxWidth: None, maxHeight: None },
                vec![],
            )
            .unwrap();

        let shared = cache.join("shared.png");
        let shared_uri = file_address(&shared).unwrap();
        let t1 = {
            let e = editor.clone();
            let h = photo.handle.clone();
            let u = shared_uri.clone();
            std::thread::spawn(move || e.save(h, PhotoOutput { uri: u, format: "png".into(), quality: 1.0 }).is_ok())
        };
        let t2 = {
            let e = editor.clone();
            let h = photo.handle.clone();
            let u = shared_uri.clone();
            std::thread::spawn(move || e.save(h, PhotoOutput { uri: u, format: "png".into(), quality: 1.0 }).is_ok())
        };
        let wins = usize::from(t1.join().unwrap()) + usize::from(t2.join().unwrap());
        assert_eq!(wins, 1);
        assert!(shared.is_file());

        // Reject overwriting existing file, escaping cacheDir, unsupported format, bad quality, and bad sources.
        let existing_err = editor
            .save(photo.handle.clone(), PhotoOutput { uri: shared_uri, format: "png".into(), quality: 1.0 })
            .unwrap_err();
        assert_eq!(existing_err.code, "E_FAILED");

        let escape_uri = format!("{}/../outside/escape.png", file_address(&cache).unwrap());
        for bad_out in [
            PhotoOutput { uri: file_address(&outside.join("out.png")).unwrap(), format: "png".into(), quality: 1.0 },
            PhotoOutput { uri: escape_uri, format: "png".into(), quality: 1.0 },
            PhotoOutput { uri: "file://example.org/invalid.png".into(), format: "png".into(), quality: 1.0 },
            PhotoOutput { uri: file_address(&cache.join("bad.webp")).unwrap(), format: "webp".into(), quality: 1.0 },
            PhotoOutput { uri: file_address(&cache.join("bad-q.jpg")).unwrap(), format: "jpeg".into(), quality: 1.1 },
            PhotoOutput { uri: file_address(&cache.join("bad-nan.jpg")).unwrap(), format: "jpeg".into(), quality: f64::NAN },
        ] {
            let err = editor.save(photo.handle.clone(), bad_out).unwrap_err();
            assert_eq!(err.code, "E_ARGUMENT");
        }
        assert!(!cache.join("bad.webp").exists());
        assert!(!outside.join("escape.png").exists());
        assert_eq!(fs::read(&src_path).unwrap(), original_src_bytes);

        for bad_src in [
            PhotoSource { uri: None, handle: None, maxWidth: None, maxHeight: None },
            PhotoSource { uri: Some("https://example.org/a.jpg".into()), handle: None, maxWidth: None, maxHeight: None },
            PhotoSource { uri: Some(src_path.to_string_lossy().into_owned()), handle: None, maxWidth: None, maxHeight: None },
            PhotoSource { uri: Some(file_address(&src_path).unwrap()), handle: Some(photo.handle.clone()), maxWidth: None, maxHeight: None },
            PhotoSource { uri: None, handle: Some(photo.handle.clone()), maxWidth: Some(0), maxHeight: None },
        ] {
            let err = editor.render(bad_src, vec![]).unwrap_err();
            assert_eq!(err.code, "E_ARGUMENT");
        }

        for bad_edit in [
            PhotoEdit { kind: PhotoEditKind::Crop, originX: Some(i64::MAX), originY: Some(0), width: Some(1), height: Some(1), degrees: None },
            PhotoEdit { kind: PhotoEditKind::Resize, width: None, height: Some(-1), originX: None, originY: None, degrees: None },
            PhotoEdit { kind: PhotoEditKind::Rotate, width: None, height: None, originX: None, originY: None, degrees: Some(f64::NAN) },
        ] {
            let err = editor
                .render(
                    PhotoSource { uri: None, handle: Some(photo.handle.clone()), maxWidth: None, maxHeight: None },
                    vec![bad_edit],
                )
                .unwrap_err();
            assert_eq!(err.code, "E_ARGUMENT");
        }

        editor.release_resources();
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn arbitrary_rotation_jpeg_quality_and_png_alpha_round_trip() {
        let (root, cache, outside) = temp_workspace("alpha45");
        let src_path = outside.join("semi.png");
        let mut img = RgbaImage { width: 40, height: 20, pixels: vec![0u8; 40 * 20 * 4] };
        for px in img.pixels.chunks_exact_mut(4) {
            px.copy_from_slice(&[200, 100, 50, 128]);
        }
        let png_bytes = WinRtPhotoCodec.encode(&img, PhotoFormat::Png, 1.0).unwrap();
        fs::write(&src_path, png_bytes).unwrap();

        let editor = PhotoEditorModule::with_cache_dir(cache.clone());
        let loaded = editor
            .render(
                PhotoSource { uri: Some(file_address(&src_path).unwrap()), handle: None, maxWidth: None, maxHeight: None },
                vec![],
            )
            .unwrap();
        let png_out = cache.join("roundtrip.png");
        editor
            .save(loaded.handle.clone(), PhotoOutput { uri: file_address(&png_out).unwrap(), format: "png".into(), quality: 1.0 })
            .unwrap();
        let decoded_png = WinRtPhotoCodec.decode(&png_out, None, None).unwrap();
        assert_eq!((decoded_png.width, decoded_png.height), (40, 20));
        assert_eq!(&decoded_png.pixels[0..4], &[200, 100, 50, 128]);

        // Arbitrary 45-degree rotation expands bounding box and saves cleanly to JPEG at varying qualities.
        let rotated = editor
            .render(
                PhotoSource { uri: None, handle: Some(loaded.handle.clone()), maxWidth: None, maxHeight: None },
                vec![PhotoEdit { kind: PhotoEditKind::Rotate, width: None, height: None, originX: None, originY: None, degrees: Some(45.0) }],
            )
            .unwrap();
        let expected_edge = ((40.0_f64 + 20.0_f64) * std::f64::consts::FRAC_1_SQRT_2 - 1e-9).ceil() as i64;
        assert_eq!((rotated.width, rotated.height), (expected_edge, expected_edge));

        let low_q = cache.join("q-low.jpg");
        let high_q = cache.join("q-high.jpg");
        editor
            .save(rotated.handle.clone(), PhotoOutput { uri: file_address(&low_q).unwrap(), format: "jpeg".into(), quality: 0.1 })
            .unwrap();
        editor
            .save(rotated.handle, PhotoOutput { uri: file_address(&high_q).unwrap(), format: "jpeg".into(), quality: 0.95 })
            .unwrap();
        let high_img = WinRtPhotoCodec.decode(&high_q, None, None).unwrap();
        assert_eq!((high_img.width as i64, high_img.height as i64), (expected_edge, expected_edge));
        assert!(fs::metadata(&high_q).unwrap().len() >= fs::metadata(&low_q).unwrap().len());

        editor.release_resources();
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn in_flight_release_resources_and_corrupt_input_fail_closed() {
        let (root, cache, outside) = temp_workspace("inflight");
        let corrupt = outside.join("corrupt.jpg");
        fs::write(&corrupt, b"not a valid image").unwrap();

        let real_editor = PhotoEditorModule::with_cache_dir(cache.clone());
        let corrupt_err = real_editor
            .render(
                PhotoSource { uri: Some(file_address(&corrupt).unwrap()), handle: None, maxWidth: None, maxHeight: None },
                vec![],
            )
            .unwrap_err();
        assert_eq!(corrupt_err.code, "E_FAILED");

        // Verify release_resources() during an in-flight decode fails render and retains nothing.
        struct BlockingCodec {
            started: std::sync::mpsc::Sender<()>,
            resume: Mutex<std::sync::mpsc::Receiver<()>>,
        }
        impl PhotoCodec for BlockingCodec {
            fn decode(&self, _: &Path, _: Option<i64>, _: Option<i64>) -> Result<RgbaImage, ModuleError> {
                let _ = self.started.send(());
                let _ = self.resume.lock().unwrap().recv();
                Ok(quadrant_image(16, 16))
            }
            fn encode(&self, _: &RgbaImage, _: PhotoFormat, _: f64) -> Result<Vec<u8>, ModuleError> {
                Ok(vec![1])
            }
        }
        let (started_tx, started_rx) = std::sync::mpsc::channel();
        let (resume_tx, resume_rx) = std::sync::mpsc::channel();
        let editor = Arc::new(PhotoEditorModule::with_codec(
            cache,
            Arc::new(BlockingCodec { started: started_tx, resume: Mutex::new(resume_rx) }),
        ));
        let worker = {
            let e = editor.clone();
            let uri = file_address(&corrupt).unwrap();
            std::thread::spawn(move || {
                e.render(PhotoSource { uri: Some(uri), handle: None, maxWidth: None, maxHeight: None }, vec![])
            })
        };
        started_rx.recv().unwrap();
        editor.release_resources();
        resume_tx.send(()).unwrap();
        let err = worker.join().unwrap().unwrap_err();
        assert_eq!(err.code, "E_FAILED");
        assert!(editor.state.lock().unwrap().images.is_empty());

        let _ = fs::remove_dir_all(root);
    }
}
