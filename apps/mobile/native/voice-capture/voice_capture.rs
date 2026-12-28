// VoiceCapture on Windows: foreground AAC M4A capture via Win32 waveIn + Media Foundation
// IMFSinkWriter, read-only Windows Privacy microphone consent check, dBFS metering, and exclusive
// cache-dir M4A export. Spec: VoiceCapture.native.ts next to this file.
use crate::voice_capture_spec::*;
use bake_runtime::app_directories::AppDirectories;
use bake_runtime::file_address::{file_path, is_file_address};
use bake_runtime::modules::{ModuleError, Subscription};
use std::ffi::c_void;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

const MIN_METERING_DBFS: f64 = -160.0;
const MAX_PCM16_AMPLITUDE: f64 = 32_767.0;

type Emit = dyn Fn(VoiceProgress) + Send + Sync;

// --- Pure validation, metering, device classification, and cache URI helpers ---

fn validate_format(format: &VoiceFormat) -> Result<(), ModuleError> {
    if !(8_000..=192_000).contains(&format.sampleRate) {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            format!("VoiceCapture.prepare: sampleRate out of range ({}).", format.sampleRate),
        ));
    }
    if !(1..=2).contains(&format.channels) {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            "VoiceCapture.prepare: channels must be 1 or 2.",
        ));
    }
    if !(8_000..=512_000).contains(&format.bitRate) {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            format!("VoiceCapture.prepare: bitRate out of range ({}).", format.bitRate),
        ));
    }
    Ok(())
}

/// Maps requested format to a parameter set supported by Windows' built-in AAC Encoder MFT
/// (44.1kHz or 48kHz, 1 or 2 channels, bitrate in {96, 128, 160, 192} kbps).
fn normalize_aac_format(format: &VoiceFormat) -> (u32, u16, u32) {
    let sample_rate = if format.sampleRate >= 46_050 { 48_000 } else { 44_100 };
    let channels = format.channels.clamp(1, 2) as u16;
    let supported_rates = [96_000u32, 128_000, 160_000, 192_000];
    let requested = format.bitRate.clamp(8_000, 512_000) as u32;
    let bit_rate = supported_rates
        .into_iter()
        .min_by_key(|&candidate| candidate.abs_diff(requested))
        .unwrap_or(128_000);
    (sample_rate, channels, bit_rate)
}

fn pcm16le_peak_dbfs(bytes: &[u8]) -> f64 {
    let peak = bytes
        .chunks_exact(2)
        .map(|chunk| i32::from(i16::from_le_bytes([chunk[0], chunk[1]])).unsigned_abs())
        .max()
        .unwrap_or(0);
    if peak == 0 {
        return MIN_METERING_DBFS;
    }
    let ratio = (peak as f64 / MAX_PCM16_AMPLITUDE).min(1.0);
    (20.0 * ratio.log10()).clamp(MIN_METERING_DBFS, 0.0)
}

/// Encodes an executable path as Windows' `ConsentStore\microphone\NonPackaged` subkey name
/// (strips `\\?\` verbatim prefix and replaces path separators with `#`).
fn encode_non_packaged_exe_key(exe_path: &Path) -> Option<String> {
    let raw = exe_path.to_str()?;
    let stripped = raw.strip_prefix(r"\\?\").unwrap_or(raw);
    if stripped.is_empty() {
        return None;
    }
    Some(stripped.replace(['\\', '/'], "#"))
}

/// Pure Windows privacy evaluation covering Group Policy (`LetAppsAccessMicrophone == 2`),
/// machine/user ConsentStore, `NonPackaged`, and per-executable `NonPackaged\<exe>` overrides.
fn evaluate_windows_microphone_privacy(
    policy_let_apps_access_mic: Option<u32>,
    hklm_base: Option<&str>,
    hklm_non_packaged: Option<&str>,
    hkcu_base: Option<&str>,
    hkcu_non_packaged: Option<&str>,
    hkcu_exe: Option<&str>,
) -> VoicePermission {
    if policy_let_apps_access_mic == Some(2) {
        return VoicePermission { granted: false, canAskAgain: false };
    }
    let is_deny = |v: Option<&str>| v.is_some_and(|s| s.eq_ignore_ascii_case("Deny"));
    if is_deny(hklm_base)
        || is_deny(hklm_non_packaged)
        || is_deny(hkcu_base)
        || is_deny(hkcu_non_packaged)
        || is_deny(hkcu_exe)
    {
        VoicePermission { granted: false, canAskAgain: false }
    } else {
        VoicePermission { granted: true, canAskAgain: true }
    }
}

const HRESULT_E_ACCESSDENIED: i32 = 0x8007_0005u32 as i32;

fn classify_win32_start_error(hr: Option<i32>, permission_granted: bool) -> &'static str {
    if !permission_granted || hr == Some(HRESULT_E_ACCESSDENIED) {
        "E_PERMISSION"
    } else {
        "E_FAILED"
    }
}

/// Exports `temp_file` to a brand-new file at `dest` without loading the file into RAM:
/// prefers same-volume atomic `hard_link` (O(1) RAM, 0 extra disk, atomic no-clobber),
/// falling back to streaming `io::copy` into `CREATE_NEW` on filesystems without hard links.
fn export_temp_file_exclusive(temp_file: &Path, dest: &Path) -> Result<(), ModuleError> {
    let meta = fs::metadata(temp_file)
        .map_err(|e| ModuleError::new("E_FAILED", format!("VoiceCapture.finish: cannot stat capture ({e}).")))?;
    if !meta.is_file() || meta.len() == 0 {
        return Err(ModuleError::new("E_FAILED", "VoiceCapture.finish: recording produced no audio data."));
    }
    match fs::hard_link(temp_file, dest) {
        Ok(()) => return Ok(()),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
            return Err(ModuleError::new("E_FAILED", "VoiceCapture.finish: output file already exists."));
        }
        Err(_) => {}
    }
    stream_copy_exclusive(temp_file, dest)
}

fn stream_copy_exclusive(temp_file: &Path, dest: &Path) -> Result<(), ModuleError> {
    let mut src = File::open(temp_file)
        .map_err(|e| ModuleError::new("E_FAILED", format!("VoiceCapture.finish: cannot read capture ({e}).")))?;
    let mut file = OpenOptions::new().write(true).create_new(true).open(dest).map_err(|e| {
        if e.kind() == io::ErrorKind::AlreadyExists {
            ModuleError::new("E_FAILED", "VoiceCapture.finish: output file already exists.")
        } else {
            ModuleError::new("E_FAILED", format!("VoiceCapture.finish: cannot create output file ({e})."))
        }
    })?;
    if let Err(e) = io::copy(&mut src, &mut file).and_then(|_| file.flush()) {
        drop(file);
        let _ = fs::remove_file(dest);
        return Err(ModuleError::new("E_FAILED", format!("VoiceCapture.finish: write failed ({e}).")));
    }
    Ok(())
}

fn classify_input_kind(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    if lower.contains("bluetooth") || lower.contains("hands-free") || lower.contains("airpods") || lower.contains("buds") {
        "BluetoothSCO"
    } else if lower.contains("usb") {
        "USBAudio"
    } else if lower.contains("line in") || lower.contains("line-in") {
        "LineIn"
    } else if lower.contains("headset") || lower.contains("wired") || lower.contains("jack") || lower.contains("external") {
        "MicrophoneWired"
    } else {
        "MicrophoneBuiltIn"
    }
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
    if raw_uri.is_empty() || !is_file_address(raw_uri) {
        return Err(ModuleError::new("E_ARGUMENT", "VoiceCapture.finish: expected a local file URI."));
    }
    if raw_uri.ends_with('/') || raw_uri.ends_with('\\') {
        return Err(ModuleError::new("E_ARGUMENT", "VoiceCapture.finish: output URI must name a file."));
    }
    let raw_path = file_path(raw_uri)
        .map_err(|why| ModuleError::new("E_ARGUMENT", format!("VoiceCapture.finish: invalid URI ({why}).")))?;
    let target = PathBuf::from(&*raw_path);
    if target.file_name().is_none() {
        return Err(ModuleError::new("E_ARGUMENT", "VoiceCapture.finish: output URI must name a file."));
    }
    fs::create_dir_all(cache_dir)
        .map_err(|e| ModuleError::new("E_FAILED", format!("VoiceCapture.finish: cannot access cache directory ({e}).")))?;
    let canonical_cache = fs::canonicalize(cache_dir)
        .map_err(|e| ModuleError::new("E_FAILED", format!("VoiceCapture.finish: cannot resolve cache directory ({e}).")))?;
    let resolved = resolve_canonical_with_missing_tail(&target)
        .map_err(|e| ModuleError::new("E_ARGUMENT", format!("VoiceCapture.finish: invalid output path ({e}).")))?;
    if !resolved.starts_with(&canonical_cache) || resolved == canonical_cache {
        return Err(ModuleError::new(
            "E_ARGUMENT",
            "VoiceCapture.finish: output URI must stay inside the app cache directory.",
        ));
    }
    Ok((canonical_cache, resolved))
}

// --- Backend traits ---

#[derive(Debug, Clone, PartialEq)]
enum CaptureEvent {
    Meter { duration_millis: i64, dbfs: f64 },
    Interrupted(String),
}

trait PermissionProvider: Send + Sync + 'static {
    fn check(&self, request: bool) -> Result<VoicePermission, ModuleError>;
}

trait CaptureHandle: Send {
    fn pause(&mut self) -> Result<(), String>;
    fn resume(&mut self) -> Result<(), String>;
    fn finish(self: Box<Self>) -> Result<(), String>;
    fn discard(self: Box<Self>);
}

trait VoiceBackend: Send + Sync + 'static {
    fn list_inputs(&self) -> Result<Vec<VoiceInputDevice>, String>;
    fn start_capture(
        &self,
        temp_file: PathBuf,
        format: VoiceFormat,
        preferred_uid: Option<String>,
        notify: Arc<dyn Fn(CaptureEvent) + Send + Sync>,
    ) -> Result<Box<dyn CaptureHandle>, ModuleError>;
}

// --- Windows OS permission, Media Foundation AAC M4A writer, and waveIn capture ---

mod win32 {
    use super::*;
    use std::ptr;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    impl Guid {
        const fn from_u128(v: u128) -> Self {
            Self {
                data1: (v >> 96) as u32,
                data2: ((v >> 80) & 0xffff) as u16,
                data3: ((v >> 64) & 0xffff) as u16,
                data4: (v as u64).to_be_bytes(),
            }
        }
    }

    const MF_VERSION: u32 = 131_184;
    const MFSTARTUP_NOSOCKET: u32 = 1;

    const MF_MEDIA_TYPE_AUDIO: Guid = Guid::from_u128(0x73647561_0000_0010_8000_00aa00389b71);
    const MF_AUDIO_FORMAT_AAC: Guid = Guid::from_u128(0x00001610_0000_0010_8000_00aa00389b71);
    const MF_AUDIO_FORMAT_PCM: Guid = Guid::from_u128(0x00000001_0000_0010_8000_00aa00389b71);
    const MF_MT_MAJOR_TYPE: Guid = Guid::from_u128(0x48eba18e_f8c9_4687_bf11_0a74c9f96a8f);
    const MF_MT_SUBTYPE: Guid = Guid::from_u128(0xf7e34c9a_42e8_4714_b74b_cb29d72c35e5);
    const MF_MT_AUDIO_BITS_PER_SAMPLE: Guid = Guid::from_u128(0xf2deb57f_40fa_4764_aa33_ed4f2d1ff669);
    const MF_MT_AUDIO_SAMPLES_PER_SECOND: Guid = Guid::from_u128(0x5faeeae7_0290_4c31_9e8a_c534f68d9dba);
    const MF_MT_AUDIO_NUM_CHANNELS: Guid = Guid::from_u128(0x37e48bf5_645e_4c5b_89de_ada9e29b696a);
    const MF_MT_AUDIO_AVG_BYTES_PER_SECOND: Guid = Guid::from_u128(0x1aab75c8_cfef_451c_ab95_ac034b8e1731);
    const MF_MT_AUDIO_BLOCK_ALIGNMENT: Guid = Guid::from_u128(0x322de230_9eeb_43bd_ab7a_ff412251541d);
    const MF_MT_AAC_PAYLOAD_TYPE: Guid = Guid::from_u128(0xbfbabe79_7434_4d1c_94f0_72a3b9e17188);
    const MF_MT_AAC_AUDIO_PROFILE_LEVEL_INDICATION: Guid =
        Guid::from_u128(0x7632f0e6_9538_4d61_acda_ea29c8c14456);
    const MF_TRANSCODE_CONTAINERTYPE: Guid = Guid::from_u128(0x150ff23f_4abc_478b_ac4f_e1916fba1cca);
    const MF_TRANSCODE_CONTAINER_MPEG4: Guid = Guid::from_u128(0xdc6cd05d_b9d0_40ef_bd35_fa622c1ab28a);

    const HKEY_CURRENT_USER: isize = -2147483647isize;
    const HKEY_LOCAL_MACHINE: isize = -2147483646isize;
    const RRF_RT_REG_SZ: u32 = 0x0000_0002;
    const RRF_RT_REG_DWORD: u32 = 0x0000_0010;

    const WAVE_FORMAT_PCM: u16 = 1;
    const WAVE_MAPPER: u32 = u32::MAX;
    const CALLBACK_EVENT: u32 = 0x0005_0000;
    const WHDR_DONE: u32 = 0x0000_0001;
    const WAIT_OBJECT_0: u32 = 0;
    const WAIT_TIMEOUT: u32 = 0x0000_0102;

    #[repr(C)]
    struct WaveInCapsW {
        w_mid: u16,
        w_pid: u16,
        v_driver_version: u32,
        sz_pname: [u16; 32],
        dw_formats: u32,
        w_channels: u16,
        w_reserved1: u16,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct WaveFormatEx {
        w_format_tag: u16,
        n_channels: u16,
        n_samples_per_sec: u32,
        n_avg_bytes_per_sec: u32,
        n_block_align: u16,
        w_bits_per_sample: u16,
        cb_size: u16,
    }

    #[repr(C)]
    struct WaveHdr {
        lp_data: *mut u8,
        dw_buffer_length: u32,
        dw_bytes_recorded: u32,
        dw_user: usize,
        dw_flags: u32,
        dw_loops: u32,
        lp_next: *mut WaveHdr,
        reserved: usize,
    }

    #[link(name = "ole32")]
    unsafe extern "system" {
        fn CoIncrementMTAUsage(cookie: *mut *mut c_void) -> i32;
    }

    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn RegGetValueW(
            hkey: isize,
            subkey: *const u16,
            value: *const u16,
            flags: u32,
            pdw_type: *mut u32,
            pv_data: *mut c_void,
            pcb_data: *mut u32,
        ) -> i32;
    }

    #[link(name = "mfplat")]
    unsafe extern "system" {
        fn MFStartup(version: u32, flags: u32) -> i32;
        fn MFCreateAttributes(out: *mut *mut c_void, initial_size: u32) -> i32;
        fn MFCreateMediaType(out: *mut *mut c_void) -> i32;
        fn MFCreateMemoryBuffer(max_length: u32, out: *mut *mut c_void) -> i32;
        fn MFCreateSample(out: *mut *mut c_void) -> i32;
    }

    #[link(name = "mfreadwrite")]
    unsafe extern "system" {
        fn MFCreateSinkWriterFromURL(
            output_url: *const u16,
            byte_stream: *mut c_void,
            attributes: *mut c_void,
            out: *mut *mut c_void,
        ) -> i32;
    }

    #[link(name = "winmm")]
    unsafe extern "system" {
        fn waveInGetNumDevs() -> u32;
        fn waveInGetDevCapsW(device_id: usize, caps: *mut WaveInCapsW, size: u32) -> u32;
        fn waveInOpen(
            phwi: *mut *mut c_void,
            device_id: u32,
            pwfx: *const WaveFormatEx,
            dw_callback: usize,
            dw_instance: usize,
            fdw_open: u32,
        ) -> u32;
        fn waveInPrepareHeader(hwi: *mut c_void, pwh: *mut WaveHdr, cbwh: u32) -> u32;
        fn waveInUnprepareHeader(hwi: *mut c_void, pwh: *mut WaveHdr, cbwh: u32) -> u32;
        fn waveInAddBuffer(hwi: *mut c_void, pwh: *mut WaveHdr, cbwh: u32) -> u32;
        fn waveInStart(hwi: *mut c_void) -> u32;
        fn waveInStop(hwi: *mut c_void) -> u32;
        fn waveInReset(hwi: *mut c_void) -> u32;
        fn waveInClose(hwi: *mut c_void) -> u32;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateEventW(attrs: *mut c_void, manual_reset: i32, initial_state: i32, name: *const u16) -> *mut c_void;
        fn SetEvent(handle: *mut c_void) -> i32;
        fn WaitForSingleObject(handle: *mut c_void, millis: u32) -> u32;
        fn CloseHandle(handle: *mut c_void) -> i32;
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn check_hr(hr: i32, where_msg: &str) -> Result<(), String> {
        if hr >= 0 {
            Ok(())
        } else {
            Err(format!("{where_msg} (HRESULT 0x{:08X})", hr as u32))
        }
    }

    struct ComPtr(*mut c_void);
    impl ComPtr {
        fn null() -> Self {
            Self(ptr::null_mut())
        }
        fn as_ptr(&self) -> *mut c_void {
            self.0
        }
        fn vtable(&self) -> *const usize {
            unsafe { *(self.0 as *const *const usize) }
        }
    }
    impl Drop for ComPtr {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    let release: unsafe extern "system" fn(*mut c_void) -> u32 =
                        std::mem::transmute(*self.vtable().add(2));
                    release(self.0);
                }
                self.0 = ptr::null_mut();
            }
        }
    }

    // Verified against windows-0.62.2 IMFAttributes_Vtbl / IMFMediaBuffer_Vtbl / IMFSample_Vtbl / IMFSinkWriter_Vtbl.
    unsafe fn attr_set_uint32(obj: &ComPtr, key: &Guid, value: u32) -> i32 {
        let f: unsafe extern "system" fn(*mut c_void, *const Guid, u32) -> i32 =
            unsafe { std::mem::transmute(*obj.vtable().add(21)) };
        unsafe { f(obj.as_ptr(), key, value) }
    }

    unsafe fn attr_set_guid(obj: &ComPtr, key: &Guid, value: &Guid) -> i32 {
        let f: unsafe extern "system" fn(*mut c_void, *const Guid, *const Guid) -> i32 =
            unsafe { std::mem::transmute(*obj.vtable().add(24)) };
        unsafe { f(obj.as_ptr(), key, value) }
    }

    unsafe fn buf_lock(buf: &ComPtr, out: *mut *mut u8) -> i32 {
        let f: unsafe extern "system" fn(*mut c_void, *mut *mut u8, *mut u32, *mut u32) -> i32 =
            unsafe { std::mem::transmute(*buf.vtable().add(3)) };
        unsafe { f(buf.as_ptr(), out, ptr::null_mut(), ptr::null_mut()) }
    }

    unsafe fn buf_unlock(buf: &ComPtr) -> i32 {
        let f: unsafe extern "system" fn(*mut c_void) -> i32 =
            unsafe { std::mem::transmute(*buf.vtable().add(4)) };
        unsafe { f(buf.as_ptr()) }
    }

    unsafe fn buf_set_current_length(buf: &ComPtr, len: u32) -> i32 {
        let f: unsafe extern "system" fn(*mut c_void, u32) -> i32 =
            unsafe { std::mem::transmute(*buf.vtable().add(6)) };
        unsafe { f(buf.as_ptr(), len) }
    }

    unsafe fn sample_set_time(sample: &ComPtr, hns: i64) -> i32 {
        let f: unsafe extern "system" fn(*mut c_void, i64) -> i32 =
            unsafe { std::mem::transmute(*sample.vtable().add(36)) };
        unsafe { f(sample.as_ptr(), hns) }
    }

    unsafe fn sample_set_duration(sample: &ComPtr, hns: i64) -> i32 {
        let f: unsafe extern "system" fn(*mut c_void, i64) -> i32 =
            unsafe { std::mem::transmute(*sample.vtable().add(38)) };
        unsafe { f(sample.as_ptr(), hns) }
    }

    unsafe fn sample_add_buffer(sample: &ComPtr, buf: &ComPtr) -> i32 {
        let f: unsafe extern "system" fn(*mut c_void, *mut c_void) -> i32 =
            unsafe { std::mem::transmute(*sample.vtable().add(42)) };
        unsafe { f(sample.as_ptr(), buf.as_ptr()) }
    }

    unsafe fn writer_add_stream(writer: &ComPtr, media_type: &ComPtr, stream_idx: *mut u32) -> i32 {
        let f: unsafe extern "system" fn(*mut c_void, *mut c_void, *mut u32) -> i32 =
            unsafe { std::mem::transmute(*writer.vtable().add(3)) };
        unsafe { f(writer.as_ptr(), media_type.as_ptr(), stream_idx) }
    }

    unsafe fn writer_set_input_type(writer: &ComPtr, stream_idx: u32, media_type: &ComPtr) -> i32 {
        let f: unsafe extern "system" fn(*mut c_void, u32, *mut c_void, *mut c_void) -> i32 =
            unsafe { std::mem::transmute(*writer.vtable().add(4)) };
        unsafe { f(writer.as_ptr(), stream_idx, media_type.as_ptr(), ptr::null_mut()) }
    }

    unsafe fn writer_begin_writing(writer: &ComPtr) -> i32 {
        let f: unsafe extern "system" fn(*mut c_void) -> i32 =
            unsafe { std::mem::transmute(*writer.vtable().add(5)) };
        unsafe { f(writer.as_ptr()) }
    }

    unsafe fn writer_write_sample(writer: &ComPtr, stream_idx: u32, sample: &ComPtr) -> i32 {
        let f: unsafe extern "system" fn(*mut c_void, u32, *mut c_void) -> i32 =
            unsafe { std::mem::transmute(*writer.vtable().add(6)) };
        unsafe { f(writer.as_ptr(), stream_idx, sample.as_ptr()) }
    }

    unsafe fn writer_finalize(writer: &ComPtr) -> i32 {
        let f: unsafe extern "system" fn(*mut c_void) -> i32 =
            unsafe { std::mem::transmute(*writer.vtable().add(11)) };
        unsafe { f(writer.as_ptr()) }
    }

    pub fn ensure_mf_mta() -> Result<(), String> {
        static INIT: OnceLock<Result<(), String>> = OnceLock::new();
        INIT.get_or_init(|| {
            let mut cookie: *mut c_void = ptr::null_mut();
            let _ = unsafe { CoIncrementMTAUsage(&mut cookie) };
            let hr = unsafe { MFStartup(MF_VERSION, MFSTARTUP_NOSOCKET) };
            check_hr(hr, "MFStartup failed")
        })
        .clone()
    }

    /// Real Windows Media Foundation AAC-LC inside MPEG-4 (.m4a) writer.
    pub struct MediaFoundationAacWriter {
        writer: ComPtr,
        stream_index: u32,
        sample_rate: u32,
        channels: u16,
        total_frames: u64,
        finalized: bool,
    }

    // COM MTA-initialized IMFSinkWriter is safe to move to the dedicated capture thread.
    unsafe impl Send for MediaFoundationAacWriter {}

    impl MediaFoundationAacWriter {
        pub fn create(path: &Path, sample_rate: u32, channels: u16, bit_rate: u32) -> Result<Self, String> {
            ensure_mf_mta()?;
            let mut attrs = ComPtr::null();
            check_hr(unsafe { MFCreateAttributes(&mut attrs.0, 1) }, "MFCreateAttributes")?;
            check_hr(
                unsafe { attr_set_guid(&attrs, &MF_TRANSCODE_CONTAINERTYPE, &MF_TRANSCODE_CONTAINER_MPEG4) },
                "Set container MPEG4",
            )?;

            let path_w = wide(&path.to_string_lossy());
            let mut writer = ComPtr::null();
            check_hr(
                unsafe { MFCreateSinkWriterFromURL(path_w.as_ptr(), ptr::null_mut(), attrs.as_ptr(), &mut writer.0) },
                "MFCreateSinkWriterFromURL",
            )?;

            let mut out_type = ComPtr::null();
            check_hr(unsafe { MFCreateMediaType(&mut out_type.0) }, "MFCreateMediaType(out)")?;
            unsafe {
                check_hr(attr_set_guid(&out_type, &MF_MT_MAJOR_TYPE, &MF_MEDIA_TYPE_AUDIO), "out major")?;
                check_hr(attr_set_guid(&out_type, &MF_MT_SUBTYPE, &MF_AUDIO_FORMAT_AAC), "out subtype")?;
                check_hr(attr_set_uint32(&out_type, &MF_MT_AUDIO_BITS_PER_SAMPLE, 16), "out bits")?;
                check_hr(attr_set_uint32(&out_type, &MF_MT_AUDIO_SAMPLES_PER_SECOND, sample_rate), "out rate")?;
                check_hr(attr_set_uint32(&out_type, &MF_MT_AUDIO_NUM_CHANNELS, u32::from(channels)), "out ch")?;
                check_hr(
                    attr_set_uint32(&out_type, &MF_MT_AUDIO_AVG_BYTES_PER_SECOND, bit_rate / 8),
                    "out bitrate",
                )?;
                check_hr(attr_set_uint32(&out_type, &MF_MT_AAC_PAYLOAD_TYPE, 0), "out aac payload")?;
                check_hr(
                    attr_set_uint32(&out_type, &MF_MT_AAC_AUDIO_PROFILE_LEVEL_INDICATION, 0x29),
                    "out aac profile",
                )?;
            }
            let mut stream_index = 0u32;
            check_hr(unsafe { writer_add_stream(&writer, &out_type, &mut stream_index) }, "AddStream(AAC)")?;

            let block_align = u32::from(channels) * 2;
            let mut in_type = ComPtr::null();
            check_hr(unsafe { MFCreateMediaType(&mut in_type.0) }, "MFCreateMediaType(in)")?;
            unsafe {
                check_hr(attr_set_guid(&in_type, &MF_MT_MAJOR_TYPE, &MF_MEDIA_TYPE_AUDIO), "in major")?;
                check_hr(attr_set_guid(&in_type, &MF_MT_SUBTYPE, &MF_AUDIO_FORMAT_PCM), "in subtype")?;
                check_hr(attr_set_uint32(&in_type, &MF_MT_AUDIO_BITS_PER_SAMPLE, 16), "in bits")?;
                check_hr(attr_set_uint32(&in_type, &MF_MT_AUDIO_SAMPLES_PER_SECOND, sample_rate), "in rate")?;
                check_hr(attr_set_uint32(&in_type, &MF_MT_AUDIO_NUM_CHANNELS, u32::from(channels)), "in ch")?;
                check_hr(attr_set_uint32(&in_type, &MF_MT_AUDIO_BLOCK_ALIGNMENT, block_align), "in align")?;
                check_hr(
                    attr_set_uint32(&in_type, &MF_MT_AUDIO_AVG_BYTES_PER_SECOND, sample_rate * block_align),
                    "in avg bytes",
                )?;
            }
            check_hr(unsafe { writer_set_input_type(&writer, stream_index, &in_type) }, "SetInputMediaType(PCM)")?;
            check_hr(unsafe { writer_begin_writing(&writer) }, "BeginWriting")?;

            Ok(Self {
                writer,
                stream_index,
                sample_rate,
                channels,
                total_frames: 0,
                finalized: false,
            })
        }

        pub fn write_pcm_bytes(&mut self, pcm: &[u8]) -> Result<i64, String> {
            let frame_bytes = (self.channels as usize) * 2;
            let usable = (pcm.len() / frame_bytes) * frame_bytes;
            if usable == 0 {
                return Ok(self.duration_millis());
            }
            let frames = (usable / frame_bytes) as u64;
            let start_hns = ((self.total_frames as u128 * 10_000_000) / u128::from(self.sample_rate)) as i64;
            let dur_hns = ((frames as u128 * 10_000_000) / u128::from(self.sample_rate)) as i64;

            let mut buf = ComPtr::null();
            check_hr(unsafe { MFCreateMemoryBuffer(usable as u32, &mut buf.0) }, "MFCreateMemoryBuffer")?;
            let mut dst: *mut u8 = ptr::null_mut();
            check_hr(unsafe { buf_lock(&buf, &mut dst) }, "IMFMediaBuffer::Lock")?;
            unsafe {
                ptr::copy_nonoverlapping(pcm.as_ptr(), dst, usable);
                let _ = buf_unlock(&buf);
                check_hr(buf_set_current_length(&buf, usable as u32), "SetCurrentLength")?;
            }

            let mut sample = ComPtr::null();
            check_hr(unsafe { MFCreateSample(&mut sample.0) }, "MFCreateSample")?;
            unsafe {
                check_hr(sample_add_buffer(&sample, &buf), "AddBuffer")?;
                check_hr(sample_set_time(&sample, start_hns), "SetSampleTime")?;
                check_hr(sample_set_duration(&sample, dur_hns), "SetSampleDuration")?;
                check_hr(writer_write_sample(&self.writer, self.stream_index, &sample), "WriteSample")?;
            }
            self.total_frames += frames;
            Ok(self.duration_millis())
        }

        pub fn duration_millis(&self) -> i64 {
            ((self.total_frames as u128 * 1_000) / u128::from(self.sample_rate)) as i64
        }

        pub fn finalize(mut self) -> Result<(), String> {
            if self.finalized {
                return Ok(());
            }
            self.finalized = true;
            check_hr(unsafe { writer_finalize(&self.writer) }, "IMFSinkWriter::Finalize")
        }
    }

    fn read_reg_string(root: isize, subkey: &str, value_name: &str) -> Option<String> {
        let sub_w = wide(subkey);
        let val_w = wide(value_name);
        let mut bytes: u32 = 0;
        let status = unsafe {
            RegGetValueW(
                root,
                sub_w.as_ptr(),
                val_w.as_ptr(),
                RRF_RT_REG_SZ,
                ptr::null_mut(),
                ptr::null_mut(),
                &mut bytes,
            )
        };
        if status != 0 || bytes == 0 {
            return None;
        }
        let mut buf = vec![0u16; (bytes as usize).div_ceil(2)];
        let status2 = unsafe {
            RegGetValueW(
                root,
                sub_w.as_ptr(),
                val_w.as_ptr(),
                RRF_RT_REG_SZ,
                ptr::null_mut(),
                buf.as_mut_ptr().cast(),
                &mut bytes,
            )
        };
        if status2 != 0 {
            return None;
        }
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..len]))
    }

    fn read_reg_dword(root: isize, subkey: &str, value_name: &str) -> Option<u32> {
        let sub_w = wide(subkey);
        let val_w = wide(value_name);
        let mut data: u32 = 0;
        let mut bytes: u32 = std::mem::size_of::<u32>() as u32;
        let status = unsafe {
            RegGetValueW(
                root,
                sub_w.as_ptr(),
                val_w.as_ptr(),
                RRF_RT_REG_DWORD,
                ptr::null_mut(),
                (&mut data as *mut u32).cast(),
                &mut bytes,
            )
        };
        (status == 0).then_some(data)
    }

    pub struct Win32MicrophonePermission;

    impl PermissionProvider for Win32MicrophonePermission {
        fn check(&self, _request: bool) -> Result<VoicePermission, ModuleError> {
            // Read-only Windows Privacy & Group Policy check; never opens audio hardware or prompts.
            const POLICY: &str = r"SOFTWARE\Policies\Microsoft\Windows\AppPrivacy";
            const BASE: &str = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone";
            const NON_PACKAGED: &str = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged";

            let policy = read_reg_dword(HKEY_LOCAL_MACHINE, POLICY, "LetAppsAccessMicrophone");
            let hklm_base = read_reg_string(HKEY_LOCAL_MACHINE, BASE, "Value");
            let hklm_non_packaged = read_reg_string(HKEY_LOCAL_MACHINE, NON_PACKAGED, "Value");
            let hkcu_base = read_reg_string(HKEY_CURRENT_USER, BASE, "Value");
            let hkcu_non_packaged = read_reg_string(HKEY_CURRENT_USER, NON_PACKAGED, "Value");
            let hkcu_exe = std::env::current_exe()
                .ok()
                .and_then(|p| encode_non_packaged_exe_key(&p))
                .and_then(|encoded| {
                    let subkey = format!(r"{NON_PACKAGED}\{encoded}");
                    read_reg_string(HKEY_CURRENT_USER, &subkey, "Value")
                });
            Ok(evaluate_windows_microphone_privacy(
                policy,
                hklm_base.as_deref(),
                hklm_non_packaged.as_deref(),
                hkcu_base.as_deref(),
                hkcu_non_packaged.as_deref(),
                hkcu_exe.as_deref(),
            ))
        }
    }

    pub struct Win32VoiceBackend;

    impl Win32VoiceBackend {
        fn parse_device_id(uid: Option<&str>) -> Result<u32, String> {
            let Some(uid) = uid else {
                return Ok(WAVE_MAPPER);
            };
            let idx = uid
                .strip_prefix("wavein:")
                .and_then(|s| s.parse::<u32>().ok())
                .ok_or_else(|| format!("Unknown microphone input \"{uid}\"."))?;
            let count = unsafe { waveInGetNumDevs() };
            if idx >= count {
                return Err(format!("Selected microphone \"{uid}\" is no longer connected."));
            }
            Ok(idx)
        }
    }

    struct RawEvent(*mut c_void);
    unsafe impl Send for RawEvent {}
    unsafe impl Sync for RawEvent {}
    impl Drop for RawEvent {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CloseHandle(self.0) };
                self.0 = ptr::null_mut();
            }
        }
    }

    struct WaveInCaptureHandle {
        paused: Arc<AtomicBool>,
        stop_flag: Arc<AtomicBool>,
        discard_flag: Arc<AtomicBool>,
        wake_event: Arc<RawEvent>,
        worker: Option<std::thread::JoinHandle<Result<(), String>>>,
    }

    impl WaveInCaptureHandle {
        fn signal_stop(&self, discard: bool) {
            if discard {
                self.discard_flag.store(true, Ordering::Release);
            }
            self.stop_flag.store(true, Ordering::Release);
            unsafe {
                SetEvent(self.wake_event.0);
            }
        }

        fn join_if_other_thread(&mut self) {
            if let Some(handle) = self.worker.take() {
                // Interruption notifications run on the capture thread itself; never self-join.
                if handle.thread().id() != std::thread::current().id() {
                    let _ = handle.join();
                }
            }
        }
    }

    impl CaptureHandle for WaveInCaptureHandle {
        fn pause(&mut self) -> Result<(), String> {
            self.paused.store(true, Ordering::Release);
            Ok(())
        }

        fn resume(&mut self) -> Result<(), String> {
            self.paused.store(false, Ordering::Release);
            Ok(())
        }

        fn finish(mut self: Box<Self>) -> Result<(), String> {
            self.signal_stop(false);
            match self.worker.take() {
                Some(handle) if handle.thread().id() != std::thread::current().id() => {
                    handle.join().unwrap_or_else(|_| Err("Capture thread panicked.".into()))
                }
                _ => Ok(()),
            }
        }

        fn discard(mut self: Box<Self>) {
            self.signal_stop(true);
            self.join_if_other_thread();
        }
    }

    impl Drop for WaveInCaptureHandle {
        fn drop(&mut self) {
            self.signal_stop(true);
            self.join_if_other_thread();
        }
    }

    impl VoiceBackend for Win32VoiceBackend {
        fn list_inputs(&self) -> Result<Vec<VoiceInputDevice>, String> {
            let count = unsafe { waveInGetNumDevs() };
            let mut out = Vec::with_capacity(count as usize);
            for id in 0..count {
                let mut caps: WaveInCapsW = unsafe { std::mem::zeroed() };
                let res = unsafe { waveInGetDevCapsW(id as usize, &mut caps, std::mem::size_of::<WaveInCapsW>() as u32) };
                if res != 0 {
                    continue;
                }
                let len = caps.sz_pname.iter().position(|&c| c == 0).unwrap_or(caps.sz_pname.len());
                let name = String::from_utf16_lossy(&caps.sz_pname[..len]).trim().to_string();
                let kind = classify_input_kind(&name).to_string();
                let display = if name.is_empty() { kind.clone() } else { name };
                out.push(VoiceInputDevice {
                    uid: format!("wavein:{id}"),
                    name: display,
                    kind,
                });
            }
            Ok(out)
        }

        fn start_capture(
            &self,
            temp_file: PathBuf,
            format: VoiceFormat,
            preferred_uid: Option<String>,
            notify: Arc<dyn Fn(CaptureEvent) + Send + Sync>,
        ) -> Result<Box<dyn CaptureHandle>, ModuleError> {
            let device_id = Self::parse_device_id(preferred_uid.as_deref())
                .map_err(|msg| ModuleError::new("E_NOT_FOUND", format!("VoiceCapture.start: {msg}")))?;
            let (sample_rate, channels, bit_rate) = normalize_aac_format(&format);
            let writer = MediaFoundationAacWriter::create(&temp_file, sample_rate, channels, bit_rate).map_err(|msg| {
                let hr = msg
                    .contains("0x80070005")
                    .then_some(HRESULT_E_ACCESSDENIED);
                let granted = Win32MicrophonePermission.check(false).map(|p| p.granted).unwrap_or(true);
                ModuleError::new(classify_win32_start_error(hr, granted), format!("VoiceCapture.start: {msg}"))
            })?;

            let event_raw = unsafe { CreateEventW(ptr::null_mut(), 0, 0, ptr::null()) };
            if event_raw.is_null() {
                return Err(ModuleError::new("E_FAILED", "VoiceCapture.start: CreateEventW failed."));
            }
            let wake_event = Arc::new(RawEvent(event_raw));

            let block_align = channels * 2;
            let wfx = WaveFormatEx {
                w_format_tag: WAVE_FORMAT_PCM,
                n_channels: channels,
                n_samples_per_sec: sample_rate,
                n_avg_bytes_per_sec: sample_rate * u32::from(block_align),
                n_block_align: block_align,
                w_bits_per_sample: 16,
                cb_size: 0,
            };
            let mut hwi: *mut c_void = ptr::null_mut();
            let open_res = unsafe {
                waveInOpen(&mut hwi, device_id, &wfx, wake_event.0 as usize, 0, CALLBACK_EVENT)
            };
            if open_res != 0 || hwi.is_null() {
                drop(writer);
                let granted = Win32MicrophonePermission.check(false).map(|p| p.granted).unwrap_or(true);
                let code = classify_win32_start_error(None, granted);
                return Err(ModuleError::new(
                    code,
                    format!("VoiceCapture.start: waveInOpen failed (MMRESULT {open_res})."),
                ));
            }

            let hwi_addr = hwi as usize;
            let paused = Arc::new(AtomicBool::new(false));
            let stop_flag = Arc::new(AtomicBool::new(false));
            let discard_flag = Arc::new(AtomicBool::new(false));
            let worker_paused = paused.clone();
            let worker_stop = stop_flag.clone();
            let worker_discard = discard_flag.clone();
            let worker_event = wake_event.clone();

            let worker = std::thread::Builder::new()
                .name("VoiceCapture-IO".into())
                .spawn(move || -> Result<(), String> {
                    let mut writer = Some(writer);
                    let hwi = hwi_addr as *mut c_void;
                    let frames_per_buf = (sample_rate / 16).max(256) as usize; // ~62ms chunks
                    let buf_bytes = frames_per_buf * usize::from(block_align);
                    let mut storage: Vec<Vec<u8>> = (0..4).map(|_| vec![0u8; buf_bytes]).collect();
                    let mut headers: Vec<Box<WaveHdr>> = storage
                        .iter_mut()
                        .map(|buf| {
                            Box::new(WaveHdr {
                                lp_data: buf.as_mut_ptr(),
                                dw_buffer_length: buf.len() as u32,
                                dw_bytes_recorded: 0,
                                dw_user: 0,
                                dw_flags: 0,
                                dw_loops: 0,
                                lp_next: ptr::null_mut(),
                                reserved: 0,
                            })
                        })
                        .collect();

                    let hdr_size = std::mem::size_of::<WaveHdr>() as u32;
                    let mut setup_err: Option<String> = None;
                    for hdr in &mut headers {
                        let p = unsafe { waveInPrepareHeader(hwi, &mut **hdr, hdr_size) };
                        let a = if p == 0 { unsafe { waveInAddBuffer(hwi, &mut **hdr, hdr_size) } } else { p };
                        if a != 0 {
                            setup_err = Some(format!("waveInAddBuffer failed (MMRESULT {a})."));
                            break;
                        }
                    }
                    if setup_err.is_none() {
                        let s = unsafe { waveInStart(hwi) };
                        if s != 0 {
                            setup_err = Some(format!("waveInStart failed (MMRESULT {s})."));
                        }
                    }

                    let mut capture_err = setup_err;
                    if capture_err.is_none() {
                        while !worker_stop.load(Ordering::Acquire) {
                            let wait = unsafe { WaitForSingleObject(worker_event.0, 100) };
                            if wait != WAIT_OBJECT_0 && wait != WAIT_TIMEOUT {
                                capture_err = Some("Audio capture wait failed.".into());
                                break;
                            }
                            for hdr in &mut headers {
                                if hdr.dw_flags & WHDR_DONE == 0 {
                                    continue;
                                }
                                let recorded = hdr.dw_bytes_recorded as usize;
                                if recorded > 0 && !worker_paused.load(Ordering::Acquire) && !worker_discard.load(Ordering::Acquire) {
                                    let slice = unsafe { std::slice::from_raw_parts(hdr.lp_data, recorded) };
                                    if let Some(w) = writer.as_mut() {
                                        match w.write_pcm_bytes(slice) {
                                            Ok(duration_millis) => {
                                                notify(CaptureEvent::Meter {
                                                    duration_millis,
                                                    dbfs: pcm16le_peak_dbfs(slice),
                                                });
                                            }
                                            Err(err) => {
                                                capture_err = Some(err);
                                                break;
                                            }
                                        }
                                    }
                                }
                                if !worker_stop.load(Ordering::Acquire) {
                                    hdr.dw_bytes_recorded = 0;
                                    let res = unsafe { waveInAddBuffer(hwi, &mut **hdr, hdr_size) };
                                    if res != 0 {
                                        capture_err = Some(format!("Microphone disconnected (MMRESULT {res})."));
                                        break;
                                    }
                                }
                            }
                            if capture_err.is_some() {
                                break;
                            }
                        }
                    }

                    unsafe {
                        let _ = waveInStop(hwi);
                        let _ = waveInReset(hwi);
                    }

                    // Drain any final partially-filled buffer returned by waveInReset on clean finish.
                    if capture_err.is_none() && !worker_discard.load(Ordering::Acquire) && !worker_paused.load(Ordering::Acquire) {
                        for hdr in &mut headers {
                            if hdr.dw_flags & WHDR_DONE != 0 && hdr.dw_bytes_recorded > 0 {
                                let recorded = hdr.dw_bytes_recorded as usize;
                                let slice = unsafe { std::slice::from_raw_parts(hdr.lp_data, recorded) };
                                if let Some(w) = writer.as_mut() {
                                    if let Err(err) = w.write_pcm_bytes(slice) {
                                        capture_err = Some(err);
                                        break;
                                    }
                                }
                            }
                        }
                    }

                    unsafe {
                        for hdr in &mut headers {
                            let _ = waveInUnprepareHeader(hwi, &mut **hdr, hdr_size);
                        }
                        let _ = waveInClose(hwi);
                    }

                    if let Some(err) = capture_err {
                        // Release IMFSinkWriter's file handle BEFORE notifying so cleanup_session can delete temp_file on Windows.
                        drop(writer.take());
                        if !worker_discard.load(Ordering::Acquire) {
                            notify(CaptureEvent::Interrupted(err.clone()));
                        }
                        return Err(err);
                    }
                    if worker_discard.load(Ordering::Acquire) {
                        drop(writer.take());
                        return Ok(());
                    }
                    match writer.take() {
                        Some(w) => w.finalize(),
                        None => Ok(()),
                    }
                })
                .map_err(|e| {
                    unsafe {
                        let _ = waveInClose(hwi);
                    }
                    ModuleError::new("E_FAILED", format!("VoiceCapture.start: failed to spawn capture thread ({e})."))
                })?;

            Ok(Box::new(WaveInCaptureHandle {
                paused,
                stop_flag,
                discard_flag,
                wake_event,
                worker: Some(worker),
            }))
        }
    }
}

// --- VoiceCaptureModule state machine ---

#[derive(Clone, Copy, PartialEq, Eq)]
enum SessionState {
    Prepared,
    Recording,
    Paused,
}

struct CaptureSession {
    token: u64,
    id: String,
    format: VoiceFormat,
    temp_file: PathBuf,
    selected_input_uid: Option<String>,
    state: SessionState,
    duration_millis: i64,
    handle: Option<Box<dyn CaptureHandle>>,
}

struct PendingPrepare {
    seq: u64,
    id: String,
    canceled: Arc<AtomicBool>,
}

struct InFlightFinish {
    id: String,
    canceled: Arc<AtomicBool>,
}

struct ModuleState {
    next_token: u64,
    prepare_seq: u64,
    pending_prepare: Option<PendingPrepare>,
    finishing: Option<InFlightFinish>,
    active: Option<CaptureSession>,
}

pub struct VoiceCaptureModule {
    cache_dir: PathBuf,
    permissions: Arc<dyn PermissionProvider>,
    backend: Arc<dyn VoiceBackend>,
    state: Arc<Mutex<ModuleState>>,
    listener: Arc<Mutex<Option<Arc<Emit>>>>,
}

impl Default for VoiceCaptureModule {
    fn default() -> Self {
        Self::with_dependencies(
            AppDirectories::current().cache.clone(),
            Arc::new(win32::Win32MicrophonePermission),
            Arc::new(win32::Win32VoiceBackend),
        )
    }
}

impl VoiceCaptureModule {
    fn with_dependencies(
        cache_dir: PathBuf,
        permissions: Arc<dyn PermissionProvider>,
        backend: Arc<dyn VoiceBackend>,
    ) -> Self {
        Self {
            cache_dir,
            permissions,
            backend,
            state: Arc::new(Mutex::new(ModuleState {
                next_token: 1,
                prepare_seq: 0,
                pending_prepare: None,
                finishing: None,
                active: None,
            })),
            listener: Arc::new(Mutex::new(None)),
        }
    }

    fn emit_to(listener: &Arc<Mutex<Option<Arc<Emit>>>>, progress: VoiceProgress) {
        let cb = listener.lock().ok().and_then(|g| g.clone());
        if let Some(cb) = cb {
            cb(progress);
        }
    }

    fn cleanup_session(mut session: CaptureSession) {
        if let Some(handle) = session.handle.take() {
            handle.discard();
        }
        let _ = fs::remove_file(&session.temp_file);
    }

    pub fn release_resources(&self) {
        *self.listener.lock().unwrap_or_else(|e| e.into_inner()) = None;
        let dropped = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            guard.prepare_seq += 1;
            if let Some(pending) = guard.pending_prepare.take() {
                pending.canceled.store(true, Ordering::Release);
            }
            if let Some(finishing) = guard.finishing.take() {
                finishing.canceled.store(true, Ordering::Release);
            }
            guard.active.take()
        };
        if let Some(session) = dropped {
            Self::cleanup_session(session);
        }
    }
}

impl Drop for VoiceCaptureModule {
    fn drop(&mut self) {
        self.release_resources();
    }
}

impl VoiceCaptureSpec for VoiceCaptureModule {
    fn permission(&self, request: bool) -> Result<VoicePermission, ModuleError> {
        self.permissions.check(request)
    }

    fn prepare(&self, id: String, format: VoiceFormat) -> Result<Vec<VoiceInputDevice>, ModuleError> {
        if id.trim().is_empty() {
            return Err(ModuleError::new("E_ARGUMENT", "VoiceCapture.prepare: id must not be blank."));
        }
        validate_format(&format)?;
        if !self.permissions.check(false)?.granted {
            return Err(ModuleError::new(
                "E_PERMISSION",
                "VoiceCapture.prepare: microphone permission is not granted.",
            ));
        }

        // Reserve a monotonic prepare generation before calling list_inputs() so concurrent
        // discard(id), release_resources(), or a newer prepare() cancels stale installs cleanly.
        let (my_seq, my_canceled) = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            guard.prepare_seq += 1;
            let seq = guard.prepare_seq;
            if let Some(prev) = guard.pending_prepare.take() {
                prev.canceled.store(true, Ordering::Release);
            }
            let canceled = Arc::new(AtomicBool::new(false));
            guard.pending_prepare = Some(PendingPrepare {
                seq,
                id: id.clone(),
                canceled: canceled.clone(),
            });
            (seq, canceled)
        };

        let inputs = match self.backend.list_inputs() {
            Ok(list) => list,
            Err(e) => {
                let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
                if guard.pending_prepare.as_ref().is_some_and(|p| p.seq == my_seq) {
                    guard.pending_prepare = None;
                }
                return Err(ModuleError::new("E_FAILED", format!("VoiceCapture.prepare: {e}")));
            }
        };

        let tmp_dir = self.cache_dir.join("voice-capture-tmp");
        if let Err(e) = fs::create_dir_all(&tmp_dir) {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if guard.pending_prepare.as_ref().is_some_and(|p| p.seq == my_seq) {
                guard.pending_prepare = None;
            }
            return Err(ModuleError::new("E_FAILED", format!("VoiceCapture.prepare: cannot create temp dir ({e}).")));
        }

        let replaced = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if guard.pending_prepare.as_ref().is_some_and(|p| p.seq == my_seq) {
                guard.pending_prepare = None;
            }
            if guard.prepare_seq != my_seq || my_canceled.load(Ordering::Acquire) {
                return Err(ModuleError::new("E_FAILED", "VoiceCapture.prepare: recording was canceled."));
            }
            let token = guard.next_token;
            guard.next_token += 1;
            let temp_file = tmp_dir.join(format!("voice-{}-{token}.m4a", std::process::id()));
            let _ = fs::remove_file(&temp_file);
            guard.active.replace(CaptureSession {
                token,
                id,
                format,
                temp_file,
                selected_input_uid: None,
                state: SessionState::Prepared,
                duration_millis: 0,
                handle: None,
            })
        };
        if let Some(old) = replaced {
            Self::cleanup_session(old);
        }
        Ok(inputs)
    }

    fn select_input(&self, id: String, uid: String) -> Result<(), ModuleError> {
        if uid.trim().is_empty() {
            return Err(ModuleError::new("E_ARGUMENT", "VoiceCapture.selectInput: uid must not be blank."));
        }
        let inputs = self
            .backend
            .list_inputs()
            .map_err(|e| ModuleError::new("E_FAILED", format!("VoiceCapture.selectInput: {e}")))?;
        if !inputs.iter().any(|d| d.uid == uid) {
            return Err(ModuleError::new(
                "E_NOT_FOUND",
                format!("VoiceCapture.selectInput: microphone \"{uid}\" is not available."),
            ));
        }
        let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let Some(current) = guard.active.as_mut().filter(|s| s.id == id) else {
            return Err(ModuleError::new(
                "E_NOT_FOUND",
                format!("VoiceCapture.selectInput: unknown capture session \"{id}\"."),
            ));
        };
        if current.state != SessionState::Prepared {
            return Err(ModuleError::new(
                "E_ARGUMENT",
                "VoiceCapture.selectInput: input can only be changed before recording starts.",
            ));
        }
        current.selected_input_uid = Some(uid);
        Ok(())
    }

    fn start(&self, id: String) -> Result<(), ModuleError> {
        let (token, temp_file, format, selected_uid) = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            let Some(current) = guard.active.as_mut().filter(|s| s.id == id) else {
                return Err(ModuleError::new(
                    "E_NOT_FOUND",
                    format!("VoiceCapture.start: unknown capture session \"{id}\"."),
                ));
            };
            match current.state {
                SessionState::Recording => return Ok(()),
                SessionState::Paused => {
                    let Some(handle) = current.handle.as_mut() else {
                        return Err(ModuleError::new("E_FAILED", "VoiceCapture.start: recorder missing."));
                    };
                    if let Err(err) = handle.resume() {
                        let failed = guard.active.take();
                        drop(guard);
                        if let Some(s) = failed {
                            Self::cleanup_session(s);
                        }
                        return Err(ModuleError::new("E_FAILED", format!("VoiceCapture.start: {err}")));
                    }
                    current.state = SessionState::Recording;
                    return Ok(());
                }
                SessionState::Prepared => (
                    current.token,
                    current.temp_file.clone(),
                    current.format.clone(),
                    current.selected_input_uid.clone(),
                ),
            }
        };

        if !self.permissions.check(false)?.granted {
            let dropped = {
                let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
                if guard.active.as_ref().is_some_and(|s| s.token == token) {
                    guard.active.take()
                } else {
                    None
                }
            };
            if let Some(s) = dropped {
                Self::cleanup_session(s);
            }
            return Err(ModuleError::new(
                "E_PERMISSION",
                "VoiceCapture.start: microphone permission is not granted.",
            ));
        }

        let state_ref = self.state.clone();
        let listener_ref = self.listener.clone();
        let notify: Arc<dyn Fn(CaptureEvent) + Send + Sync> = Arc::new(move |event| match event {
            CaptureEvent::Meter { duration_millis, dbfs } => {
                let progress = {
                    let mut guard = state_ref.lock().unwrap_or_else(|e| e.into_inner());
                    guard
                        .active
                        .as_mut()
                        .filter(|s| s.token == token && s.state == SessionState::Recording)
                        .map(|s| {
                            s.duration_millis = duration_millis;
                            VoiceProgress {
                                id: s.id.clone(),
                                durationMillis: duration_millis,
                                metering: Some(dbfs),
                                error: None,
                            }
                        })
                };
                if let Some(p) = progress {
                    Self::emit_to(&listener_ref, p);
                }
            }
            CaptureEvent::Interrupted(reason) => {
                let interrupted = {
                    let mut guard = state_ref.lock().unwrap_or_else(|e| e.into_inner());
                    if guard.active.as_ref().is_some_and(|s| s.token == token) {
                        guard.active.take()
                    } else {
                        None
                    }
                };
                if let Some(session) = interrupted {
                    let progress = VoiceProgress {
                        id: session.id.clone(),
                        durationMillis: session.duration_millis,
                        metering: None,
                        error: Some(reason),
                    };
                    Self::cleanup_session(session);
                    Self::emit_to(&listener_ref, progress);
                }
            }
        });

        let handle = match self.backend.start_capture(temp_file.clone(), format, selected_uid, notify) {
            Ok(h) => h,
            Err(err) => {
                let dropped = {
                    let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
                    if guard.active.as_ref().is_some_and(|s| s.token == token) {
                        guard.active.take()
                    } else {
                        None
                    }
                };
                if let Some(s) = dropped {
                    Self::cleanup_session(s);
                } else {
                    let _ = fs::remove_file(&temp_file);
                }
                return Err(err);
            }
        };

        let attached = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(current) = guard.active.as_mut().filter(|s| s.token == token && s.state == SessionState::Prepared) {
                current.handle = Some(handle);
                current.state = SessionState::Recording;
                None
            } else {
                Some(handle)
            }
        };
        if let Some(orphaned) = attached {
            orphaned.discard();
            // Concurrent discard/release_resources may have removed temp_file before start_capture
            // recreated it via MFCreateSinkWriterFromURL; always delete after closing the handle.
            let _ = fs::remove_file(&temp_file);
        }
        Ok(())
    }

    fn pause(&self, id: String) -> Result<(), ModuleError> {
        let progress = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            let Some(current) = guard.active.as_mut().filter(|s| s.id == id && s.state == SessionState::Recording) else {
                return Ok(());
            };
            let Some(handle) = current.handle.as_mut() else {
                return Ok(());
            };
            if let Err(err) = handle.pause() {
                let failed = guard.active.take();
                drop(guard);
                if let Some(s) = failed {
                    Self::cleanup_session(s);
                }
                return Err(ModuleError::new("E_FAILED", format!("VoiceCapture.pause: {err}")));
            }
            current.state = SessionState::Paused;
            VoiceProgress {
                id: current.id.clone(),
                durationMillis: current.duration_millis,
                metering: Some(MIN_METERING_DBFS),
                error: None,
            }
        };
        Self::emit_to(&self.listener, progress);
        Ok(())
    }

    fn finish(&self, id: String, uri: String) -> Result<(), ModuleError> {
        let (canonical_cache, dest) = resolve_cache_output_path(&uri, &self.cache_dir)?;
        if dest.exists() {
            return Err(ModuleError::new(
                "E_FAILED",
                "VoiceCapture.finish: output file already exists.",
            ));
        }

        let finish_canceled = Arc::new(AtomicBool::new(false));
        let mut session = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            let matches = guard.active.as_ref().is_some_and(|s| s.id == id);
            if !matches {
                return Err(ModuleError::new(
                    "E_NOT_FOUND",
                    format!("VoiceCapture.finish: unknown capture session \"{id}\"."),
                ));
            }
            let taken = guard.active.take().unwrap();
            if taken.state == SessionState::Prepared || taken.handle.is_none() {
                drop(guard);
                Self::cleanup_session(taken);
                return Err(ModuleError::new("E_FAILED", "VoiceCapture.finish: recording was never started."));
            }
            guard.finishing = Some(InFlightFinish {
                id: id.clone(),
                canceled: finish_canceled.clone(),
            });
            taken
        };

        let result = (|| -> Result<(), ModuleError> {
            let handle = session
                .handle
                .take()
                .ok_or_else(|| ModuleError::new("E_FAILED", "VoiceCapture.finish: recorder missing."))?;
            handle
                .finish()
                .map_err(|e| ModuleError::new("E_FAILED", format!("VoiceCapture.finish: {e}")))?;

            if finish_canceled.load(Ordering::Acquire) {
                return Err(ModuleError::new("E_FAILED", "VoiceCapture.finish: recording was canceled."));
            }

            let parent = dest
                .parent()
                .ok_or_else(|| ModuleError::new("E_ARGUMENT", "VoiceCapture.finish: invalid output directory."))?;
            fs::create_dir_all(parent)
                .map_err(|e| ModuleError::new("E_FAILED", format!("VoiceCapture.finish: cannot create directory ({e}).")))?;
            let canonical_parent = fs::canonicalize(parent)
                .map_err(|e| ModuleError::new("E_FAILED", format!("VoiceCapture.finish: cannot verify directory ({e}).")))?;
            if !canonical_parent.starts_with(&canonical_cache) {
                return Err(ModuleError::new(
                    "E_ARGUMENT",
                    "VoiceCapture.finish: output directory escaped cache directory.",
                ));
            }

            if finish_canceled.load(Ordering::Acquire) {
                return Err(ModuleError::new("E_FAILED", "VoiceCapture.finish: recording was canceled."));
            }

            export_temp_file_exclusive(&session.temp_file, &dest)
        })();

        {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if guard
                .finishing
                .as_ref()
                .is_some_and(|f| Arc::ptr_eq(&f.canceled, &finish_canceled))
            {
                guard.finishing = None;
            }
        }
        let _ = fs::remove_file(&session.temp_file);
        result
    }

    fn discard(&self, id: String) -> Result<(), ModuleError> {
        let dropped = {
            let mut guard = self.state.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(pending) = guard.pending_prepare.as_ref().filter(|p| p.id == id) {
                pending.canceled.store(true, Ordering::Release);
                guard.pending_prepare = None;
            }
            if let Some(finishing) = guard.finishing.as_ref().filter(|f| f.id == id) {
                finishing.canceled.store(true, Ordering::Release);
            }
            if guard.active.as_ref().is_some_and(|s| s.id == id) {
                guard.active.take()
            } else {
                None
            }
        };
        if let Some(session) = dropped {
            Self::cleanup_session(session);
        }
        Ok(())
    }

    fn on_progress(&self, emit: Box<Emit>) -> Result<Subscription, ModuleError> {
        let emit: Arc<Emit> = emit.into();
        let token = Arc::downgrade(&emit);
        let slot = self.listener.clone();
        *slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(emit);
        Ok(Box::new(move || {
            let mut current = slot.lock().unwrap_or_else(|e| e.into_inner());
            if current
                .as_ref()
                .is_some_and(|existing| Arc::downgrade(existing).ptr_eq(&token))
            {
                *current = None;
            }
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_runtime::file_address::file_address;
    use std::sync::atomic::AtomicUsize;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_workspace(tag: &str) -> (PathBuf, PathBuf, PathBuf) {
        static SEQ: AtomicUsize = AtomicUsize::new(1);
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        let root = std::env::temp_dir().join(format!(
            "bakenative-voice-test-{tag}-{}-{stamp}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        let cache = root.join("cache");
        let outside = root.join("outside");
        fs::create_dir_all(&cache).unwrap();
        fs::create_dir_all(&outside).unwrap();
        (root, cache, outside)
    }

    struct FakePermission {
        granted: AtomicBool,
        can_ask: AtomicBool,
        calls: Mutex<Vec<bool>>,
    }

    impl FakePermission {
        fn new(granted: bool, can_ask: bool) -> Arc<Self> {
            Arc::new(Self {
                granted: AtomicBool::new(granted),
                can_ask: AtomicBool::new(can_ask),
                calls: Mutex::new(Vec::new()),
            })
        }
    }

    impl PermissionProvider for FakePermission {
        fn check(&self, request: bool) -> Result<VoicePermission, ModuleError> {
            self.calls.lock().unwrap().push(request);
            Ok(VoicePermission {
                granted: self.granted.load(Ordering::Acquire),
                canAskAgain: self.can_ask.load(Ordering::Acquire),
            })
        }
    }

    struct RecordedCapture {
        temp_file: PathBuf,
        preferred_uid: Option<String>,
        notify: Arc<dyn Fn(CaptureEvent) + Send + Sync>,
        events: Arc<Mutex<Vec<String>>>,
        discarded: Arc<AtomicBool>,
    }

    struct FakeCaptureHandle {
        temp_file: PathBuf,
        payload: Vec<u8>,
        events: Arc<Mutex<Vec<String>>>,
        discarded: Arc<AtomicBool>,
    }

    impl CaptureHandle for FakeCaptureHandle {
        fn pause(&mut self) -> Result<(), String> {
            self.events.lock().unwrap().push("pause".into());
            Ok(())
        }
        fn resume(&mut self) -> Result<(), String> {
            self.events.lock().unwrap().push("resume".into());
            Ok(())
        }
        fn finish(self: Box<Self>) -> Result<(), String> {
            self.events.lock().unwrap().push("finish".into());
            fs::write(&self.temp_file, &self.payload).map_err(|e| e.to_string())
        }
        fn discard(self: Box<Self>) {
            self.discarded.store(true, Ordering::Release);
            self.events.lock().unwrap().push("discard".into());
        }
    }

    struct FakeVoiceBackend {
        inputs: Mutex<Vec<VoiceInputDevice>>,
        payload: Vec<u8>,
        captures: Mutex<Vec<RecordedCapture>>,
    }

    impl FakeVoiceBackend {
        fn new() -> Arc<Self> {
            Arc::new(Self {
                inputs: Mutex::new(vec![
                    VoiceInputDevice { uid: "wavein:0".into(), name: "Built-in Mic".into(), kind: "MicrophoneBuiltIn".into() },
                    VoiceInputDevice { uid: "wavein:1".into(), name: "USB Mic".into(), kind: "USBAudio".into() },
                    VoiceInputDevice { uid: "wavein:2".into(), name: "Bluetooth Headset".into(), kind: "BluetoothSCO".into() },
                ]),
                payload: b"\x00\x00\x00\x18ftypM4A \x00\x00\x00\x00M4A mp42".to_vec(),
                captures: Mutex::new(Vec::new()),
            })
        }
    }

    impl VoiceBackend for FakeVoiceBackend {
        fn list_inputs(&self) -> Result<Vec<VoiceInputDevice>, String> {
            Ok(self.inputs.lock().unwrap().clone())
        }
        fn start_capture(
            &self,
            temp_file: PathBuf,
            _format: VoiceFormat,
            preferred_uid: Option<String>,
            notify: Arc<dyn Fn(CaptureEvent) + Send + Sync>,
        ) -> Result<Box<dyn CaptureHandle>, ModuleError> {
            fs::write(&temp_file, b"in-progress")
                .map_err(|e| ModuleError::new("E_FAILED", e.to_string()))?;
            let events = Arc::new(Mutex::new(vec!["start".to_string()]));
            let discarded = Arc::new(AtomicBool::new(false));
            self.captures.lock().unwrap().push(RecordedCapture {
                temp_file: temp_file.clone(),
                preferred_uid,
                notify,
                events: events.clone(),
                discarded: discarded.clone(),
            });
            Ok(Box::new(FakeCaptureHandle {
                temp_file,
                payload: self.payload.clone(),
                events,
                discarded,
            }))
        }
    }

    fn default_format() -> VoiceFormat {
        VoiceFormat { sampleRate: 44_100, channels: 1, bitRate: 128_000 }
    }

    #[test]
    fn pure_helpers_validate_formats_metering_and_device_kinds() {
        assert!(validate_format(&default_format()).is_ok());
        assert_eq!(validate_format(&VoiceFormat { sampleRate: 1000, channels: 1, bitRate: 128_000 }).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(validate_format(&VoiceFormat { sampleRate: 44_100, channels: 3, bitRate: 128_000 }).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(validate_format(&VoiceFormat { sampleRate: 44_100, channels: 1, bitRate: 1000 }).unwrap_err().code, "E_ARGUMENT");

        assert_eq!(normalize_aac_format(&VoiceFormat { sampleRate: 16_000, channels: 1, bitRate: 64_000 }), (44_100, 1, 96_000));
        assert_eq!(normalize_aac_format(&VoiceFormat { sampleRate: 48_000, channels: 2, bitRate: 192_000 }), (48_000, 2, 192_000));

        let le_bytes = |samples: &[i16]| -> Vec<u8> {
            samples.iter().flat_map(|s| s.to_le_bytes()).collect()
        };
        assert_eq!(pcm16le_peak_dbfs(&[]), -160.0);
        assert_eq!(pcm16le_peak_dbfs(&le_bytes(&[0, 0])), -160.0);
        assert!((pcm16le_peak_dbfs(&le_bytes(&[32_767])) - 0.0).abs() < 1e-6);
        assert!((pcm16le_peak_dbfs(&le_bytes(&[-32_768])) - 0.0).abs() < 1e-6);
        assert!((-20.5..-19.5).contains(&pcm16le_peak_dbfs(&le_bytes(&[3277]))));

        assert_eq!(classify_input_kind("AirPods Pro Hands-Free"), "BluetoothSCO");
        assert_eq!(classify_input_kind("Blue Yeti USB Microphone"), "USBAudio");
        assert_eq!(classify_input_kind("Line In (Realtek)"), "LineIn");
        assert_eq!(classify_input_kind("Wired Headset Mic"), "MicrophoneWired");
        assert_eq!(classify_input_kind("Microphone Array (Intel)"), "MicrophoneBuiltIn");
    }

    #[test]
    fn win32_permission_check_is_read_only_and_deterministic() {
        let perm = win32::Win32MicrophonePermission;
        let a = perm.check(false).unwrap();
        let b = perm.check(true).unwrap();
        assert_eq!(a, b);
    }

    #[test]
    fn media_foundation_aac_writer_encodes_real_m4a_from_synthetic_pcm() {
        let (root, cache, _) = temp_workspace("mf-aac");
        let m4a_path = cache.join("synthetic.m4a");
        let mut writer = win32::MediaFoundationAacWriter::create(&m4a_path, 44_100, 1, 128_000).unwrap();

        // Feed ~0.5s of synthetic 440Hz PCM16 sine wave (zero microphone hardware touched).
        let total_samples = 22_050usize;
        let mut pcm = Vec::with_capacity(total_samples * 2);
        for i in 0..total_samples {
            let t = i as f64 / 44_100.0;
            let s = ((2.0 * std::f64::consts::PI * 440.0 * t).sin() * 12_000.0) as i16;
            pcm.extend_from_slice(&s.to_le_bytes());
        }
        let duration = writer.write_pcm_bytes(&pcm).unwrap();
        assert_eq!(duration, 500);
        writer.finalize().unwrap();

        let bytes = fs::read(&m4a_path).unwrap();
        assert!(bytes.len() > 1024, "expected real encoded M4A bytes, got {}", bytes.len());
        assert_eq!(&bytes[4..8], b"ftyp", "expected ISO BMFF ftyp box");
        assert!(bytes.windows(4).any(|w| w == b"moov"), "expected finalized MP4 moov atom");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn prepare_select_start_pause_resume_and_exclusive_cache_finish() {
        let (root, cache, outside) = temp_workspace("lifecycle");
        let perm = FakePermission::new(true, true);
        let backend = FakeVoiceBackend::new();
        let module = VoiceCaptureModule::with_dependencies(cache.clone(), perm, backend.clone());

        let events = Arc::new(Mutex::new(Vec::<VoiceProgress>::new()));
        let events_sink = events.clone();
        let unsub = module
            .on_progress(Box::new(move |p| events_sink.lock().unwrap().push(p)))
            .unwrap();

        // prepare lists inputs without starting capture.
        let inputs = module.prepare("c1".into(), default_format()).unwrap();
        assert_eq!(inputs.len(), 3);
        assert!(backend.captures.lock().unwrap().is_empty());

        // Changing input repeatedly before start succeeds and keeps latest uid.
        module.select_input("c1".into(), "wavein:1".into()).unwrap();
        module.select_input("c1".into(), "wavein:2".into()).unwrap();
        assert!(backend.captures.lock().unwrap().is_empty());

        module.start("c1".into()).unwrap();
        assert_eq!(backend.captures.lock().unwrap().len(), 1);
        assert_eq!(backend.captures.lock().unwrap()[0].preferred_uid.as_deref(), Some("wavein:2"));

        // Changing input after start is rejected.
        assert_eq!(module.select_input("c1".into(), "wavein:0".into()).unwrap_err().code, "E_ARGUMENT");

        let notify = backend.captures.lock().unwrap()[0].notify.clone();
        notify(CaptureEvent::Meter { duration_millis: 240, dbfs: -12.5 });
        module.pause("c1".into()).unwrap();
        module.start("c1".into()).unwrap(); // resume
        notify(CaptureEvent::Meter { duration_millis: 480, dbfs: -6.0 });

        // Reject outside-cache, traversal, non-file, and existing-file destinations without losing session.
        let existing = cache.join("existing.m4a");
        fs::write(&existing, b"keep").unwrap();
        assert_eq!(module.finish("c1".into(), file_address(&existing).unwrap()).unwrap_err().code, "E_FAILED");
        assert_eq!(fs::read(&existing).unwrap(), b"keep");
        assert_eq!(module.finish("c1".into(), file_address(&outside.join("out.m4a")).unwrap()).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(module.finish("c1".into(), format!("{}/../outside/out.m4a", file_address(&cache).unwrap())).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(module.finish("c1".into(), "https://example.org/a.m4a".into()).unwrap_err().code, "E_ARGUMENT");

        // Export to a new file under cacheDir succeeds and deletes temp file.
        let dest = cache.join("nested").join("clip.m4a");
        module.finish("c1".into(), file_address(&dest).unwrap()).unwrap();
        assert_eq!(fs::read(&dest).unwrap(), backend.payload);
        assert!(!backend.captures.lock().unwrap()[0].temp_file.exists());
        assert_eq!(
            *backend.captures.lock().unwrap()[0].events.lock().unwrap(),
            vec!["start", "pause", "resume", "finish"]
        );

        let recorded_events = events.lock().unwrap();
        assert_eq!(recorded_events.len(), 3);
        assert_eq!(recorded_events[0].durationMillis, 240);
        assert_eq!(recorded_events[1].metering, Some(-160.0));
        assert_eq!(recorded_events[2].durationMillis, 480);

        unsub();
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn interruption_and_id_scoped_discard_clean_up_and_enforce_permissions() {
        let (root, cache, _) = temp_workspace("interrupt");
        let perm = FakePermission::new(false, false);
        let backend = FakeVoiceBackend::new();
        let module = VoiceCaptureModule::with_dependencies(cache.clone(), perm.clone(), backend.clone());

        assert_eq!(module.prepare("denied".into(), default_format()).unwrap_err().code, "E_PERMISSION");
        assert_eq!(*perm.calls.lock().unwrap(), vec![false]);

        perm.granted.store(true, Ordering::Release);
        let events = Arc::new(Mutex::new(Vec::<VoiceProgress>::new()));
        let sink = events.clone();
        let unsub = module
            .on_progress(Box::new(move |p| sink.lock().unwrap().push(p)))
            .unwrap();

        module.prepare("rec-1".into(), default_format()).unwrap();
        module.start("rec-1".into()).unwrap();
        let cap1_notify = backend.captures.lock().unwrap()[0].notify.clone();
        cap1_notify(CaptureEvent::Meter { duration_millis: 310, dbfs: -18.0 });

        // Discarding another id must not disturb rec-1.
        module.discard("other-id".into()).unwrap();
        assert!(!backend.captures.lock().unwrap()[0].discarded.load(Ordering::Acquire));

        // Interruption discards capture, removes temp file, and emits terminal error.
        cap1_notify(CaptureEvent::Interrupted("Microphone disconnected".into()));
        assert!(backend.captures.lock().unwrap()[0].discarded.load(Ordering::Acquire));
        assert!(!backend.captures.lock().unwrap()[0].temp_file.exists());
        assert_eq!(
            module.finish("rec-1".into(), file_address(&cache.join("after.m4a")).unwrap()).unwrap_err().code,
            "E_NOT_FOUND"
        );
        let ev = events.lock().unwrap();
        assert_eq!(ev.last().unwrap().id, "rec-1");
        assert_eq!(ev.last().unwrap().durationMillis, 310);
        assert_eq!(ev.last().unwrap().metering, None);
        assert_eq!(ev.last().unwrap().error.as_deref(), Some("Microphone disconnected"));
        drop(ev);

        // release_resources cleans up active capture and ignores late events.
        module.prepare("rec-2".into(), default_format()).unwrap();
        module.start("rec-2".into()).unwrap();
        let cap2_notify = backend.captures.lock().unwrap()[1].notify.clone();
        module.release_resources();
        assert!(backend.captures.lock().unwrap()[1].discarded.load(Ordering::Acquire));
        assert!(!backend.captures.lock().unwrap()[1].temp_file.exists());
        let before = events.lock().unwrap().len();
        cap2_notify(CaptureEvent::Interrupted("late".into()));
        assert_eq!(events.lock().unwrap().len(), before);

        unsub();
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn plugin_member_dispatch_and_single_owner_prepare_replacement() {
        let (root, cache, _) = temp_workspace("plugin");
        let perm = FakePermission::new(true, true);
        let backend = FakeVoiceBackend::new();
        let plugin = definition(VoiceCaptureModule::with_dependencies(
            cache.clone(),
            perm,
            backend.clone(),
        ));

        let perm_js = plugin.invoke_async("permission", &[serde_json::json!(false)]).unwrap();
        assert_eq!(perm_js["granted"], true);

        let inputs = plugin
            .invoke_async(
                "prepare",
                &[
                    serde_json::json!("owner-1"),
                    serde_json::json!({ "sampleRate": 44100, "channels": 1, "bitRate": 128000 }),
                ],
            )
            .unwrap();
        assert_eq!(inputs.as_array().unwrap().len(), 3);
        plugin.invoke("start", &[serde_json::json!("owner-1")]).unwrap();
        assert_eq!(backend.captures.lock().unwrap().len(), 1);

        // Preparing a second composer session discards owner-1 and removes its temp file.
        plugin
            .invoke_async(
                "prepare",
                &[
                    serde_json::json!("owner-2"),
                    serde_json::json!({ "sampleRate": 44100, "channels": 1, "bitRate": 128000 }),
                ],
            )
            .unwrap();
        assert!(backend.captures.lock().unwrap()[0].discarded.load(Ordering::Acquire));
        assert!(!backend.captures.lock().unwrap()[0].temp_file.exists());

        plugin
            .invoke_async("selectInput", &[serde_json::json!("owner-2"), serde_json::json!("wavein:1")])
            .unwrap();
        plugin.invoke("start", &[serde_json::json!("owner-2")]).unwrap();
        let out = cache.join("plugin-out.m4a");
        plugin
            .invoke_async("finish", &[serde_json::json!("owner-2"), serde_json::json!(file_address(&out).unwrap())])
            .unwrap();
        assert_eq!(fs::read(&out).unwrap(), backend.payload);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn privacy_evaluator_covers_group_policy_non_packaged_exe_and_access_denied_mapping() {
        assert_eq!(
            encode_non_packaged_exe_key(Path::new(r"\\?\C:\Program Files\B3Code\b3.exe")).as_deref(),
            Some("C:#Program Files#B3Code#b3.exe")
        );
        assert_eq!(
            evaluate_windows_microphone_privacy(None, None, None, None, None, None),
            VoicePermission { granted: true, canAskAgain: true }
        );
        assert_eq!(
            evaluate_windows_microphone_privacy(Some(2), Some("Allow"), Some("Allow"), Some("Allow"), Some("Allow"), Some("Allow")),
            VoicePermission { granted: false, canAskAgain: false }
        );
        assert_eq!(
            evaluate_windows_microphone_privacy(None, None, Some("Deny"), None, None, None),
            VoicePermission { granted: false, canAskAgain: false }
        );
        assert_eq!(
            evaluate_windows_microphone_privacy(None, None, None, None, Some("Allow"), Some("Deny")),
            VoicePermission { granted: false, canAskAgain: false }
        );

        assert_eq!(classify_win32_start_error(Some(HRESULT_E_ACCESSDENIED), true), "E_PERMISSION");
        assert_eq!(classify_win32_start_error(None, false), "E_PERMISSION");
        assert_eq!(classify_win32_start_error(Some(-1), true), "E_FAILED");
        assert_eq!(pcm16le_peak_dbfs(&[0xFF, 0x7F, 0x00, 0x00]), 0.0);
        assert_eq!(pcm16le_peak_dbfs(&[0x00, 0x00, 0x00, 0x00]), -160.0);

        // Backend E_PERMISSION error from start_capture propagates as E_PERMISSION and cleans up.
        struct AccessDeniedBackend;
        impl VoiceBackend for AccessDeniedBackend {
            fn list_inputs(&self) -> Result<Vec<VoiceInputDevice>, String> {
                Ok(vec![])
            }
            fn start_capture(
                &self,
                temp_file: PathBuf,
                _: VoiceFormat,
                _: Option<String>,
                _: Arc<dyn Fn(CaptureEvent) + Send + Sync>,
            ) -> Result<Box<dyn CaptureHandle>, ModuleError> {
                let _ = fs::write(&temp_file, b"partial");
                Err(ModuleError::new("E_PERMISSION", "Access denied (0x80070005)"))
            }
        }
        let (root, cache, _) = temp_workspace("perm-map");
        let module = VoiceCaptureModule::with_dependencies(
            cache.clone(),
            FakePermission::new(true, true),
            Arc::new(AccessDeniedBackend),
        );
        module.prepare("deny-start".into(), default_format()).unwrap();
        let err = module.start("deny-start".into()).unwrap_err();
        assert_eq!(err.code, "E_PERMISSION");
        let tmp_entries: Vec<_> = fs::read_dir(cache.join("voice-capture-tmp")).unwrap().collect();
        assert!(tmp_entries.is_empty());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn self_thread_interruption_closes_real_mf_writer_before_notify_without_self_join() {
        let (root, cache, _) = temp_workspace("self-interrupt");
        let (trigger_tx, trigger_rx) = std::sync::mpsc::channel::<()>();
        let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
        let temp_holder = Arc::new(Mutex::new(None::<PathBuf>));

        struct SelfInterruptHandle {
            worker: Option<std::thread::JoinHandle<()>>,
        }
        impl CaptureHandle for SelfInterruptHandle {
            fn pause(&mut self) -> Result<(), String> { Ok(()) }
            fn resume(&mut self) -> Result<(), String> { Ok(()) }
            fn finish(self: Box<Self>) -> Result<(), String> { Ok(()) }
            fn discard(mut self: Box<Self>) {
                if let Some(h) = self.worker.take() {
                    if h.thread().id() != std::thread::current().id() {
                        let _ = h.join();
                    }
                }
            }
        }
        struct SelfInterruptBackend {
            trigger_rx: Mutex<Option<std::sync::mpsc::Receiver<()>>>,
            done_tx: std::sync::mpsc::Sender<()>,
            temp_holder: Arc<Mutex<Option<PathBuf>>>,
        }
        impl VoiceBackend for SelfInterruptBackend {
            fn list_inputs(&self) -> Result<Vec<VoiceInputDevice>, String> { Ok(vec![]) }
            fn start_capture(
                &self,
                temp_file: PathBuf,
                _: VoiceFormat,
                _: Option<String>,
                notify: Arc<dyn Fn(CaptureEvent) + Send + Sync>,
            ) -> Result<Box<dyn CaptureHandle>, ModuleError> {
                let mut writer = win32::MediaFoundationAacWriter::create(&temp_file, 44_100, 1, 128_000)
                    .map_err(|e| ModuleError::new("E_FAILED", e))?;
                *self.temp_holder.lock().unwrap() = Some(temp_file);
                let rx = self.trigger_rx.lock().unwrap().take().unwrap();
                let done = self.done_tx.clone();
                let worker = std::thread::spawn(move || {
                    let _ = writer.write_pcm_bytes(&vec![0u8; 4410 * 2]);
                    let _ = rx.recv();
                    // Close writer BEFORE notifying on this same worker thread (matching Win32VoiceBackend).
                    drop(writer);
                    notify(CaptureEvent::Interrupted("Device unplugged".into()));
                    let _ = done.send(());
                });
                Ok(Box::new(SelfInterruptHandle { worker: Some(worker) }))
            }
        }

        let module = VoiceCaptureModule::with_dependencies(
            cache.clone(),
            FakePermission::new(true, true),
            Arc::new(SelfInterruptBackend {
                trigger_rx: Mutex::new(Some(trigger_rx)),
                done_tx,
                temp_holder: temp_holder.clone(),
            }),
        );
        let events = Arc::new(Mutex::new(Vec::<VoiceProgress>::new()));
        let sink = events.clone();
        let unsub = module
            .on_progress(Box::new(move |p| sink.lock().unwrap().push(p)))
            .unwrap();

        module.prepare("int-self".into(), default_format()).unwrap();
        module.start("int-self".into()).unwrap();
        let temp_path = temp_holder.lock().unwrap().clone().unwrap();
        assert!(temp_path.exists());

        trigger_tx.send(()).unwrap();
        done_rx
            .recv_timeout(std::time::Duration::from_secs(5))
            .expect("worker thread must complete without self-join deadlock");

        assert!(!temp_path.exists(), "temp M4A must be deleted once writer is dropped before notify");
        let ev = events.lock().unwrap();
        assert_eq!(ev.len(), 1);
        assert_eq!(ev[0].id, "int-self");
        assert_eq!(ev[0].error.as_deref(), Some("Device unplugged"));
        unsub();
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn races_discard_during_prepare_start_and_finish_leave_no_zombie_or_leaked_files() {
        let (root, cache, _) = temp_workspace("races");

        // 1) discard(id) while prepare(id) is blocked in list_inputs prevents zombie install.
        let (prep_in_tx, prep_in_rx) = std::sync::mpsc::channel::<()>();
        let (prep_go_tx, prep_go_rx) = std::sync::mpsc::channel::<()>();
        struct BlockingPrepareBackend {
            entered: Mutex<Option<std::sync::mpsc::Sender<()>>>,
            resume: Mutex<Option<std::sync::mpsc::Receiver<()>>>,
        }
        impl VoiceBackend for BlockingPrepareBackend {
            fn list_inputs(&self) -> Result<Vec<VoiceInputDevice>, String> {
                if let Some(tx) = self.entered.lock().unwrap().take() {
                    let _ = tx.send(());
                }
                if let Some(rx) = self.resume.lock().unwrap().take() {
                    let _ = rx.recv();
                }
                Ok(vec![])
            }
            fn start_capture(
                &self,
                _: PathBuf,
                _: VoiceFormat,
                _: Option<String>,
                _: Arc<dyn Fn(CaptureEvent) + Send + Sync>,
            ) -> Result<Box<dyn CaptureHandle>, ModuleError> {
                unreachable!()
            }
        }
        let prep_mod = Arc::new(VoiceCaptureModule::with_dependencies(
            cache.clone(),
            FakePermission::new(true, true),
            Arc::new(BlockingPrepareBackend {
                entered: Mutex::new(Some(prep_in_tx)),
                resume: Mutex::new(Some(prep_go_rx)),
            }),
        ));
        let prep_thread = {
            let m = prep_mod.clone();
            std::thread::spawn(move || m.prepare("race-prep".into(), default_format()))
        };
        prep_in_rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap();
        prep_mod.discard("race-prep".into()).unwrap();
        prep_go_tx.send(()).unwrap();
        assert_eq!(prep_thread.join().unwrap().unwrap_err().code, "E_FAILED");
        assert!(prep_mod.state.lock().unwrap().active.is_none());

        // 2) discard(id) while start(id) is blocked inside start_capture discards handle and deletes temp_file.
        let (start_in_tx, start_in_rx) = std::sync::mpsc::channel::<PathBuf>();
        let (start_go_tx, start_go_rx) = std::sync::mpsc::channel::<()>();
        let orphan_discarded = Arc::new(AtomicBool::new(false));
        struct BlockingStartBackend {
            entered: Mutex<Option<std::sync::mpsc::Sender<PathBuf>>>,
            resume: Mutex<Option<std::sync::mpsc::Receiver<()>>>,
            discarded: Arc<AtomicBool>,
        }
        impl VoiceBackend for BlockingStartBackend {
            fn list_inputs(&self) -> Result<Vec<VoiceInputDevice>, String> { Ok(vec![]) }
            fn start_capture(
                &self,
                temp_file: PathBuf,
                _: VoiceFormat,
                _: Option<String>,
                _: Arc<dyn Fn(CaptureEvent) + Send + Sync>,
            ) -> Result<Box<dyn CaptureHandle>, ModuleError> {
                if let Some(tx) = self.entered.lock().unwrap().take() {
                    let _ = tx.send(temp_file.clone());
                }
                if let Some(rx) = self.resume.lock().unwrap().take() {
                    let _ = rx.recv();
                }
                fs::write(&temp_file, b"recreated-after-discard").unwrap();
                Ok(Box::new(FakeCaptureHandle {
                    temp_file,
                    payload: vec![],
                    events: Arc::new(Mutex::new(vec![])),
                    discarded: self.discarded.clone(),
                }))
            }
        }
        let start_mod = Arc::new(VoiceCaptureModule::with_dependencies(
            cache.clone(),
            FakePermission::new(true, true),
            Arc::new(BlockingStartBackend {
                entered: Mutex::new(Some(start_in_tx)),
                resume: Mutex::new(Some(start_go_rx)),
                discarded: orphan_discarded.clone(),
            }),
        ));
        start_mod.prepare("race-start".into(), default_format()).unwrap();
        let start_thread = {
            let m = start_mod.clone();
            std::thread::spawn(move || m.start("race-start".into()))
        };
        let start_temp = start_in_rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap();
        start_mod.discard("race-start".into()).unwrap();
        start_go_tx.send(()).unwrap();
        start_thread.join().unwrap().unwrap();
        assert!(orphan_discarded.load(Ordering::Acquire));
        assert!(!start_temp.exists(), "recreated temp file from orphaned start_capture must be deleted");

        // 3) discard(id) during in-flight finish() aborts export, creates no dest, and deletes temp_file.
        let (fin_in_tx, fin_in_rx) = std::sync::mpsc::channel::<PathBuf>();
        let (fin_go_tx, fin_go_rx) = std::sync::mpsc::channel::<()>();
        struct BlockingFinishHandle {
            temp_file: PathBuf,
            entered: Option<std::sync::mpsc::Sender<PathBuf>>,
            resume: Option<std::sync::mpsc::Receiver<()>>,
        }
        impl CaptureHandle for BlockingFinishHandle {
            fn pause(&mut self) -> Result<(), String> { Ok(()) }
            fn resume(&mut self) -> Result<(), String> { Ok(()) }
            fn finish(mut self: Box<Self>) -> Result<(), String> {
                fs::write(&self.temp_file, b"finalized-m4a").map_err(|e| e.to_string())?;
                if let Some(tx) = self.entered.take() {
                    let _ = tx.send(self.temp_file.clone());
                }
                if let Some(rx) = self.resume.take() {
                    let _ = rx.recv();
                }
                Ok(())
            }
            fn discard(self: Box<Self>) {}
        }
        struct BlockingFinishBackend {
            entered: Mutex<Option<std::sync::mpsc::Sender<PathBuf>>>,
            resume: Mutex<Option<std::sync::mpsc::Receiver<()>>>,
        }
        impl VoiceBackend for BlockingFinishBackend {
            fn list_inputs(&self) -> Result<Vec<VoiceInputDevice>, String> { Ok(vec![]) }
            fn start_capture(
                &self,
                temp_file: PathBuf,
                _: VoiceFormat,
                _: Option<String>,
                _: Arc<dyn Fn(CaptureEvent) + Send + Sync>,
            ) -> Result<Box<dyn CaptureHandle>, ModuleError> {
                Ok(Box::new(BlockingFinishHandle {
                    temp_file,
                    entered: self.entered.lock().unwrap().take(),
                    resume: self.resume.lock().unwrap().take(),
                }))
            }
        }
        let fin_mod = Arc::new(VoiceCaptureModule::with_dependencies(
            cache.clone(),
            FakePermission::new(true, true),
            Arc::new(BlockingFinishBackend {
                entered: Mutex::new(Some(fin_in_tx)),
                resume: Mutex::new(Some(fin_go_rx)),
            }),
        ));
        fin_mod.prepare("race-fin".into(), default_format()).unwrap();
        fin_mod.start("race-fin".into()).unwrap();
        let dest = cache.join("aborted-finish.m4a");
        let fin_thread = {
            let m = fin_mod.clone();
            let uri = file_address(&dest).unwrap();
            std::thread::spawn(move || m.finish("race-fin".into(), uri))
        };
        let fin_temp = fin_in_rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap();
        fin_mod.discard("race-fin".into()).unwrap();
        fin_go_tx.send(()).unwrap();
        assert_eq!(fin_thread.join().unwrap().unwrap_err().code, "E_FAILED");
        assert!(!dest.exists(), "canceled finish must not create destination file");
        assert!(!fin_temp.exists(), "canceled finish must delete temp file");

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn no_clobber_hard_link_and_stream_copy_export_preserve_existing_files() {
        let (root, cache, _) = temp_workspace("export");
        let temp1 = cache.join("src1.m4a");
        let payload = vec![0x42u8; 64 * 1024 + 13];
        fs::write(&temp1, &payload).unwrap();

        let dest1 = cache.join("linked.m4a");
        export_temp_file_exclusive(&temp1, &dest1).unwrap();
        assert_eq!(fs::read(&dest1).unwrap(), payload);

        // Existing destination is never clobbered by hard_link or stream_copy_exclusive.
        let existing = cache.join("existing.m4a");
        fs::write(&existing, b"keep-original").unwrap();
        assert_eq!(export_temp_file_exclusive(&temp1, &existing).unwrap_err().code, "E_FAILED");
        assert_eq!(stream_copy_exclusive(&temp1, &existing).unwrap_err().code, "E_FAILED");
        assert_eq!(fs::read(&existing).unwrap(), b"keep-original");

        // Streaming copy path transfers multi-chunk payload accurately.
        let dest2 = cache.join("streamed.m4a");
        stream_copy_exclusive(&temp1, &dest2).unwrap();
        assert_eq!(fs::read(&dest2).unwrap(), payload);

        // Empty temp file fails closed.
        let empty = cache.join("empty.m4a");
        fs::write(&empty, b"").unwrap();
        assert_eq!(export_temp_file_exclusive(&empty, &cache.join("never.m4a")).unwrap_err().code, "E_FAILED");
        assert!(!cache.join("never.m4a").exists());

        let _ = fs::remove_dir_all(root);
    }
}
