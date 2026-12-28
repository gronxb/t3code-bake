// SystemSpeech on Windows: backed by WinRT SpeechSynthesizer + MediaPlaybackItem + MediaPlayer.
// Spec: SystemSpeech.native.ts next to this file.
use crate::system_speech_spec::*;
use bake_runtime::modules::{ModuleError, Subscription};
use std::{
    collections::HashSet,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender},
    },
};
use windows::{
    Foundation::{Collections::IVectorChangedEventArgs, TypedEventHandler},
    Media::{
        Core::{MediaCueEventArgs, MediaSource, SpeechCue, TimedMetadataKind, TimedMetadataTrack},
        Playback::{
            MediaPlaybackItem, MediaPlayer, MediaPlayerFailedEventArgs,
            TimedMetadataTrackPresentationMode,
        },
        SpeechSynthesis::{SpeechSynthesisStream, SpeechSynthesizer},
    },
    Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize},
    core::{HSTRING, Interface, Result as WinResult},
};

const MIN_SPEAKING_RATE: f64 = 0.5;
const MAX_SPEAKING_RATE: f64 = 6.0;
const DEFAULT_SPEAKING_RATE: f64 = 1.0;

type Emit = dyn Fn(SystemSpeechEvent) + Send + Sync;

fn normalize_speaking_rate(rate: Option<f64>) -> f64 {
    match rate {
        Some(value) if value.is_finite() && value > 0.0 => {
            value.clamp(MIN_SPEAKING_RATE, MAX_SPEAKING_RATE)
        }
        _ => DEFAULT_SPEAKING_RATE,
    }
}

fn normalize_lang_tag(tag: &str) -> String {
    tag.trim().replace('_', "-").to_ascii_lowercase()
}

fn dedupe_voices(raw: Vec<SystemSpeechVoice>) -> Vec<SystemSpeechVoice> {
    let mut seen = HashSet::with_capacity(raw.len());
    let mut out = Vec::with_capacity(raw.len());
    for voice in raw {
        if voice.identifier.is_empty() && voice.name.is_empty() {
            continue;
        }
        let identifier = if voice.identifier.is_empty() {
            voice.name.clone()
        } else {
            voice.identifier
        };
        let name = if voice.name.is_empty() {
            identifier.clone()
        } else {
            voice.name
        };
        if !seen.insert(identifier.clone()) {
            continue;
        }
        out.push(SystemSpeechVoice {
            identifier,
            name,
            language: voice.language,
            quality: if voice.quality.is_empty() {
                "Default".into()
            } else {
                voice.quality
            },
        });
    }
    out
}

fn select_voice_index(
    voices: &[SystemSpeechVoice],
    requested_voice: Option<&str>,
    requested_language: Option<&str>,
) -> Option<usize> {
    if let Some(voice) = requested_voice.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(idx) = voices.iter().position(|v| v.identifier == voice) {
            return Some(idx);
        }
        if let Some(idx) = voices.iter().position(|v| v.name == voice) {
            return Some(idx);
        }
    }
    if let Some(language) = requested_language
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("auto"))
    {
        let normalized = normalize_lang_tag(language);
        if let Some(idx) = voices
            .iter()
            .position(|v| normalize_lang_tag(&v.language) == normalized)
        {
            return Some(idx);
        }
        if let Some(base) = normalized.split('-').next().filter(|b| !b.is_empty()) {
            if let Some(idx) = voices.iter().position(|v| {
                let candidate = normalize_lang_tag(&v.language);
                candidate == base || candidate.starts_with(&format!("{base}-"))
            }) {
                return Some(idx);
            }
        }
    }
    None
}

fn clamp_char_index(start: i32, utf16_len: i64) -> i64 {
    i64::from(start).clamp(0, utf16_len.max(0))
}

#[derive(Debug, Clone, PartialEq)]
struct SpeakRequest {
    text: String,
    voice_id: Option<String>,
    language: Option<String>,
    rate: f64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum PlaybackSignal {
    Boundary(i64),
    Ended,
    Failed(String),
}

trait PlaybackHandle: Send {
    fn pause(&mut self) -> Result<(), String>;
    fn resume(&mut self) -> Result<(), String>;
    fn stop(&mut self);
}

trait PreparedSpeech: Send {
    fn play(
        self: Box<Self>,
        notify: Arc<dyn Fn(PlaybackSignal) + Send + Sync>,
    ) -> Result<Box<dyn PlaybackHandle>, String>;
}

trait SpeechBackend: Send + Sync + 'static {
    fn all_voices(&self) -> Result<Vec<SystemSpeechVoice>, String>;
    fn synthesize(
        &self,
        request: SpeakRequest,
        canceled: Arc<AtomicBool>,
    ) -> Result<Option<Box<dyn PreparedSpeech>>, String>;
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

struct WinRtPlayback {
    live: Arc<AtomicBool>,
    player: MediaPlayer,
    item: MediaPlaybackItem,
    source: MediaSource,
    stream: SpeechSynthesisStream,
    ended_token: i64,
    failed_token: i64,
    tracks_changed_token: i64,
    cue_tokens: Arc<Mutex<Vec<(TimedMetadataTrack, i64)>>>,
    stopped: bool,
}

impl WinRtPlayback {
    fn cleanup(&mut self) {
        if self.stopped {
            return;
        }
        self.stopped = true;
        self.live.store(false, Ordering::Release);
        let _ = self.player.RemoveMediaEnded(self.ended_token);
        let _ = self.player.RemoveMediaFailed(self.failed_token);
        let _ = self
            .item
            .RemoveTimedMetadataTracksChanged(self.tracks_changed_token);
        if let Ok(mut tokens) = self.cue_tokens.lock() {
            for (track, token) in tokens.drain(..) {
                let _ = track.RemoveCueEntered(token);
            }
        }
        let _ = self.player.Pause();
        let _ = self.player.Close();
        let _ = self.source.Close();
        let _ = self.stream.Close();
    }
}

impl PlaybackHandle for WinRtPlayback {
    fn pause(&mut self) -> Result<(), String> {
        self.player.Pause().map_err(|e| e.to_string())
    }

    fn resume(&mut self) -> Result<(), String> {
        self.player.Play().map_err(|e| e.to_string())
    }

    fn stop(&mut self) {
        self.cleanup();
    }
}

impl Drop for WinRtPlayback {
    fn drop(&mut self) {
        self.cleanup();
    }
}

fn attach_speech_tracks(
    item: &MediaPlaybackItem,
    cue_tokens: &Arc<Mutex<Vec<(TimedMetadataTrack, i64)>>>,
    attached_ids: &Arc<Mutex<HashSet<String>>>,
    live: &Arc<AtomicBool>,
    notify: &Arc<dyn Fn(PlaybackSignal) + Send + Sync>,
) {
    let Ok(tracks) = item.TimedMetadataTracks() else {
        return;
    };
    let count = tracks.Size().unwrap_or(0);
    for index in 0..count {
        let Ok(track) = tracks.GetAt(index) else {
            continue;
        };
        if track.TimedMetadataKind().ok() != Some(TimedMetadataKind::Speech) {
            continue;
        }
        let track_key = track
            .Id()
            .map(|id| id.to_string())
            .unwrap_or_else(|_| format!("speech-{index}"));
        if let Ok(mut seen) = attached_ids.lock()
            && !seen.insert(track_key)
        {
            continue;
        }
        let live_flag = live.clone();
        let cb = notify.clone();
        if let Ok(token) = track.CueEntered(&TypedEventHandler::<
            TimedMetadataTrack,
            MediaCueEventArgs,
        >::new(move |_, args| {
            if !live_flag.load(Ordering::Acquire) {
                return Ok(());
            }
            if let Some(args) = args.as_ref()
                && let Ok(cue) = args.Cue()
                && let Ok(speech_cue) = cue.cast::<SpeechCue>()
                && let Ok(start_ref) = speech_cue.StartPositionInInput()
                && let Ok(start) = start_ref.Value()
            {
                cb(PlaybackSignal::Boundary(i64::from(start)));
            }
            Ok(())
        })) {
            if let Ok(mut list) = cue_tokens.lock() {
                list.push((track, token));
            }
            let _ = tracks.SetPresentationMode(
                index,
                TimedMetadataTrackPresentationMode::ApplicationPresented,
            );
        }
    }
}

struct WinRtPreparedSpeech {
    stream: Option<SpeechSynthesisStream>,
}

impl Drop for WinRtPreparedSpeech {
    fn drop(&mut self) {
        if let Some(stream) = self.stream.take() {
            let _ = stream.Close();
        }
    }
}

impl WinRtPreparedSpeech {
    fn play_winrt(
        stream: SpeechSynthesisStream,
        notify: Arc<dyn Fn(PlaybackSignal) + Send + Sync>,
    ) -> WinResult<WinRtPlayback> {
        ensure_winrt_mta();
        let content_type = stream.ContentType()?;
        let source = MediaSource::CreateFromStream(&stream, &content_type)?;
        let item = MediaPlaybackItem::Create(&source)?;
        let player = MediaPlayer::new()?;
        player.SetAutoPlay(false)?;

        let live = Arc::new(AtomicBool::new(true));
        let cue_tokens = Arc::new(Mutex::new(Vec::new()));
        let attached_ids = Arc::new(Mutex::new(HashSet::new()));

        attach_speech_tracks(&item, &cue_tokens, &attached_ids, &live, &notify);

        let tracks_changed_token = {
            let cue_tokens = cue_tokens.clone();
            let attached_ids = attached_ids.clone();
            let live = live.clone();
            let notify = notify.clone();
            item.TimedMetadataTracksChanged(&TypedEventHandler::<
                MediaPlaybackItem,
                IVectorChangedEventArgs,
            >::new(move |sender, _| {
                if !live.load(Ordering::Acquire) {
                    return Ok(());
                }
                if let Some(sender) = sender.as_ref() {
                    attach_speech_tracks(sender, &cue_tokens, &attached_ids, &live, &notify);
                }
                Ok(())
            }))?
        };

        let ended_token = {
            let live = live.clone();
            let notify = notify.clone();
            player.MediaEnded(&TypedEventHandler::new(move |_, _| {
                if live.load(Ordering::Acquire) {
                    notify(PlaybackSignal::Ended);
                }
                Ok(())
            }))?
        };

        let failed_token = {
            let live = live.clone();
            let notify = notify.clone();
            player.MediaFailed(&TypedEventHandler::<
                MediaPlayer,
                MediaPlayerFailedEventArgs,
            >::new(move |_, args| {
                if live.load(Ordering::Acquire) {
                    let message = args
                        .as_ref()
                        .and_then(|a| a.ErrorMessage().ok())
                        .map(|s| s.to_string())
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| "Windows speech playback failed.".into());
                    notify(PlaybackSignal::Failed(message));
                }
                Ok(())
            }))?
        };

        player.SetSource(&item)?;
        player.Play()?;

        Ok(WinRtPlayback {
            live,
            player,
            item,
            source,
            stream,
            ended_token,
            failed_token,
            tracks_changed_token,
            cue_tokens,
            stopped: false,
        })
    }
}

impl PreparedSpeech for WinRtPreparedSpeech {
    fn play(
        mut self: Box<Self>,
        notify: Arc<dyn Fn(PlaybackSignal) + Send + Sync>,
    ) -> Result<Box<dyn PlaybackHandle>, String> {
        let Some(stream) = self.stream.take() else {
            return Err("Speech synthesis stream was already consumed.".into());
        };
        let playback = Self::play_winrt(stream, notify).map_err(|e| e.to_string())?;
        Ok(Box::new(playback))
    }
}

struct WinRtSpeechBackend;

impl WinRtSpeechBackend {
    fn enumerate_voices() -> WinResult<Vec<SystemSpeechVoice>> {
        let all = SpeechSynthesizer::AllVoices()?;
        let count = all.Size()?;
        let mut voices = Vec::with_capacity(count as usize);
        for index in 0..count {
            let voice = all.GetAt(index)?;
            voices.push(SystemSpeechVoice {
                identifier: voice.Id()?.to_string(),
                name: voice.DisplayName()?.to_string(),
                language: voice.Language()?.to_string(),
                quality: "Default".into(),
            });
        }
        Ok(dedupe_voices(voices))
    }

    fn synthesize_winrt(
        request: SpeakRequest,
        canceled: &AtomicBool,
    ) -> WinResult<Option<WinRtPreparedSpeech>> {
        if canceled.load(Ordering::Acquire) {
            return Ok(None);
        }
        let synth = SpeechSynthesizer::new()?;
        if let Ok(all) = SpeechSynthesizer::AllVoices() {
            let count = all.Size().unwrap_or(0);
            let mut raw = Vec::with_capacity(count as usize);
            let mut infos = Vec::with_capacity(count as usize);
            for index in 0..count {
                if let Ok(info) = all.GetAt(index) {
                    let mapped = SystemSpeechVoice {
                        identifier: info.Id().map(|s| s.to_string()).unwrap_or_default(),
                        name: info.DisplayName().map(|s| s.to_string()).unwrap_or_default(),
                        language: info.Language().map(|s| s.to_string()).unwrap_or_default(),
                        quality: "Default".into(),
                    };
                    raw.push(mapped);
                    infos.push(info);
                }
            }
            if let Some(index) = select_voice_index(
                &raw,
                request.voice_id.as_deref(),
                request.language.as_deref(),
            ) {
                let _ = synth.SetVoice(&infos[index]);
            }
        }
        if let Ok(options) = synth.Options() {
            let _ = options.SetIncludeWordBoundaryMetadata(true);
            let _ = options.SetSpeakingRate(request.rate);
        }
        if canceled.load(Ordering::Acquire) {
            let _ = synth.Close();
            return Ok(None);
        }

        let stream = synth
            .SynthesizeTextToStreamAsync(&HSTRING::from(&request.text))?
            .join()?;
        let _ = synth.Close();

        if canceled.load(Ordering::Acquire) {
            let _ = stream.Close();
            return Ok(None);
        }

        Ok(Some(WinRtPreparedSpeech {
            stream: Some(stream),
        }))
    }
}

impl SpeechBackend for WinRtSpeechBackend {
    fn all_voices(&self) -> Result<Vec<SystemSpeechVoice>, String> {
        ensure_winrt_mta();
        Self::enumerate_voices().map_err(|e| e.to_string())
    }

    fn synthesize(
        &self,
        request: SpeakRequest,
        canceled: Arc<AtomicBool>,
    ) -> Result<Option<Box<dyn PreparedSpeech>>, String> {
        ensure_winrt_mta();
        Self::synthesize_winrt(request, &canceled)
            .map(|opt| opt.map(|p| Box::new(p) as Box<dyn PreparedSpeech>))
            .map_err(|e| e.to_string())
    }
}

enum Command {
    Speak {
        text: String,
        options: SystemSpeechSpeakOptions,
    },
    Synthesized {
        session_id: u64,
        result: Result<Option<Box<dyn PreparedSpeech>>, String>,
    },
    Pause,
    Resume,
    Stop,
    Signal(u64, PlaybackSignal),
    Shutdown,
}

struct ActiveUtterance {
    session_id: u64,
    utterance_id: String,
    utf16_len: i64,
    paused: bool,
    handle: Box<dyn PlaybackHandle>,
}

enum UtteranceState {
    Synthesizing {
        session_id: u64,
        utterance_id: String,
        utf16_len: i64,
        canceled: Arc<AtomicBool>,
        paused: bool,
    },
    PausedReady {
        session_id: u64,
        utterance_id: String,
        utf16_len: i64,
        prepared: Box<dyn PreparedSpeech>,
    },
    Playing(ActiveUtterance),
}

struct Worker {
    tx: Sender<Command>,
    handle: Option<std::thread::JoinHandle<()>>,
}

impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.tx.send(Command::Shutdown);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

fn run_worker(
    rx: Receiver<Command>,
    tx: Sender<Command>,
    backend: Arc<dyn SpeechBackend>,
    listener: Arc<Mutex<Option<Arc<Emit>>>>,
    init_com: bool,
) {
    if init_com {
        ensure_winrt_mta();
    }
    let mut next_session = 0u64;
    let mut current: Option<UtteranceState> = None;

    let emit = |event: SystemSpeechEvent| {
        let current = listener.lock().ok().and_then(|guard| guard.clone());
        if let Some(callback) = current {
            callback(event);
        }
    };

    let cancel_current = |current: &mut Option<UtteranceState>| match current.take() {
        None => {}
        Some(UtteranceState::Synthesizing {
            utterance_id,
            canceled,
            ..
        }) => {
            canceled.store(true, Ordering::Release);
            emit(SystemSpeechEvent {
                utteranceId: utterance_id,
                kind: SystemSpeechEventKind::Stopped,
                charIndex: None,
                error: None,
            });
        }
        Some(UtteranceState::PausedReady {
            utterance_id,
            prepared,
            ..
        }) => {
            drop(prepared);
            emit(SystemSpeechEvent {
                utteranceId: utterance_id,
                kind: SystemSpeechEventKind::Stopped,
                charIndex: None,
                error: None,
            });
        }
        Some(UtteranceState::Playing(mut old)) => {
            old.handle.stop();
            let utterance_id = old.utterance_id;
            drop(old.handle);
            emit(SystemSpeechEvent {
                utteranceId: utterance_id,
                kind: SystemSpeechEventKind::Stopped,
                charIndex: None,
                error: None,
            });
        }
    };

    let start_prepared = |current: &mut Option<UtteranceState>,
                          session_id: u64,
                          utterance_id: String,
                          utf16_len: i64,
                          prepared: Box<dyn PreparedSpeech>| {
        let signal_tx = tx.clone();
        let notify: Arc<dyn Fn(PlaybackSignal) + Send + Sync> = Arc::new(move |signal| {
            let _ = signal_tx.send(Command::Signal(session_id, signal));
        });
        match prepared.play(notify) {
            Ok(handle) => {
                *current = Some(UtteranceState::Playing(ActiveUtterance {
                    session_id,
                    utterance_id: utterance_id.clone(),
                    utf16_len,
                    paused: false,
                    handle,
                }));
                emit(SystemSpeechEvent {
                    utteranceId: utterance_id,
                    kind: SystemSpeechEventKind::Start,
                    charIndex: None,
                    error: None,
                });
            }
            Err(message) => {
                emit(SystemSpeechEvent {
                    utteranceId: utterance_id,
                    kind: SystemSpeechEventKind::Error,
                    charIndex: None,
                    error: Some(message),
                });
            }
        }
    };

    while let Ok(command) = rx.recv() {
        match command {
            Command::Shutdown => {
                match current.take() {
                    Some(UtteranceState::Synthesizing { canceled, .. }) => {
                        canceled.store(true, Ordering::Release);
                    }
                    Some(UtteranceState::PausedReady { prepared, .. }) => {
                        drop(prepared);
                    }
                    Some(UtteranceState::Playing(mut old)) => {
                        old.handle.stop();
                    }
                    None => {}
                }
                break;
            }
            Command::Stop => {
                cancel_current(&mut current);
            }
            Command::Pause => match current.as_mut() {
                Some(UtteranceState::Synthesizing { paused, .. }) => {
                    *paused = true;
                }
                Some(UtteranceState::PausedReady { .. }) | None => {}
                Some(UtteranceState::Playing(active)) if !active.paused => {
                    if let Err(message) = active.handle.pause() {
                        if let Some(UtteranceState::Playing(mut failed)) = current.take() {
                            failed.handle.stop();
                            emit(SystemSpeechEvent {
                                utteranceId: failed.utterance_id,
                                kind: SystemSpeechEventKind::Error,
                                charIndex: None,
                                error: Some(message),
                            });
                        }
                    } else {
                        active.paused = true;
                    }
                }
                Some(UtteranceState::Playing(_)) => {}
            },
            Command::Resume => match current.take() {
                Some(UtteranceState::Synthesizing {
                    session_id,
                    utterance_id,
                    utf16_len,
                    canceled,
                    ..
                }) => {
                    current = Some(UtteranceState::Synthesizing {
                        session_id,
                        utterance_id,
                        utf16_len,
                        canceled,
                        paused: false,
                    });
                }
                Some(UtteranceState::PausedReady {
                    session_id,
                    utterance_id,
                    utf16_len,
                    prepared,
                }) => {
                    start_prepared(&mut current, session_id, utterance_id, utf16_len, prepared);
                }
                Some(UtteranceState::Playing(mut active)) => {
                    if active.paused {
                        if let Err(message) = active.handle.resume() {
                            active.handle.stop();
                            emit(SystemSpeechEvent {
                                utteranceId: active.utterance_id,
                                kind: SystemSpeechEventKind::Error,
                                charIndex: None,
                                error: Some(message),
                            });
                        } else {
                            active.paused = false;
                            current = Some(UtteranceState::Playing(active));
                        }
                    } else {
                        current = Some(UtteranceState::Playing(active));
                    }
                }
                None => {}
            },
            Command::Speak { text, options } => {
                cancel_current(&mut current);
                if text.is_empty() {
                    emit(SystemSpeechEvent {
                        utteranceId: options.utteranceId,
                        kind: SystemSpeechEventKind::Done,
                        charIndex: None,
                        error: None,
                    });
                    continue;
                }
                next_session += 1;
                let session_id = next_session;
                let utf16_len = text.encode_utf16().count() as i64;
                let utterance_id = options.utteranceId;
                let request = SpeakRequest {
                    text,
                    voice_id: options.voice,
                    language: options.language,
                    rate: normalize_speaking_rate(options.rate),
                };
                let canceled = Arc::new(AtomicBool::new(false));
                current = Some(UtteranceState::Synthesizing {
                    session_id,
                    utterance_id: utterance_id.clone(),
                    utf16_len,
                    canceled: canceled.clone(),
                    paused: false,
                });

                let synth_backend = backend.clone();
                let synth_tx = tx.clone();
                let spawn = std::thread::Builder::new()
                    .name("SystemSpeech-Synth".into())
                    .spawn(move || {
                        let result = synth_backend.synthesize(request, canceled);
                        let _ = synth_tx.send(Command::Synthesized { session_id, result });
                    });
                if let Err(err) = spawn {
                    current = None;
                    emit(SystemSpeechEvent {
                        utteranceId: utterance_id,
                        kind: SystemSpeechEventKind::Error,
                        charIndex: None,
                        error: Some(err.to_string()),
                    });
                }
            }
            Command::Synthesized { session_id, result } => {
                let matches = matches!(
                    current,
                    Some(UtteranceState::Synthesizing {
                        session_id: active_session,
                        ..
                    }) if active_session == session_id
                );
                if !matches {
                    // Canceled or superseded while synthesizing: drop prepared speech without playing.
                    drop(result);
                    continue;
                }
                let Some(UtteranceState::Synthesizing {
                    utterance_id,
                    utf16_len,
                    canceled,
                    paused,
                    ..
                }) = current.take()
                else {
                    drop(result);
                    continue;
                };
                if canceled.load(Ordering::Acquire) {
                    drop(result);
                    continue;
                }
                match result {
                    Ok(Some(prepared)) => {
                        if paused {
                            current = Some(UtteranceState::PausedReady {
                                session_id,
                                utterance_id,
                                utf16_len,
                                prepared,
                            });
                        } else {
                            start_prepared(
                                &mut current,
                                session_id,
                                utterance_id,
                                utf16_len,
                                prepared,
                            );
                        }
                    }
                    Ok(None) => {}
                    Err(message) => {
                        emit(SystemSpeechEvent {
                            utteranceId: utterance_id,
                            kind: SystemSpeechEventKind::Error,
                            charIndex: None,
                            error: Some(message),
                        });
                    }
                }
            }
            Command::Signal(session_id, signal) => {
                let matches = matches!(
                    current,
                    Some(UtteranceState::Playing(ref active)) if active.session_id == session_id
                );
                if !matches {
                    continue;
                }
                match signal {
                    PlaybackSignal::Boundary(raw_offset) => {
                        if let Some(UtteranceState::Playing(ref active)) = current {
                            let clamped = clamp_char_index(
                                raw_offset.clamp(0, i32::MAX as i64) as i32,
                                active.utf16_len,
                            );
                            emit(SystemSpeechEvent {
                                utteranceId: active.utterance_id.clone(),
                                kind: SystemSpeechEventKind::Boundary,
                                charIndex: Some(clamped),
                                error: None,
                            });
                        }
                    }
                    PlaybackSignal::Ended => {
                        if let Some(UtteranceState::Playing(finished)) = current.take() {
                            emit(SystemSpeechEvent {
                                utteranceId: finished.utterance_id,
                                kind: SystemSpeechEventKind::Done,
                                charIndex: None,
                                error: None,
                            });
                        }
                    }
                    PlaybackSignal::Failed(message) => {
                        if let Some(UtteranceState::Playing(mut failed)) = current.take() {
                            failed.handle.stop();
                            emit(SystemSpeechEvent {
                                utteranceId: failed.utterance_id,
                                kind: SystemSpeechEventKind::Error,
                                charIndex: None,
                                error: Some(message),
                            });
                        }
                    }
                }
            }
        }
    }
}

pub struct SystemSpeechModule {
    backend: Arc<dyn SpeechBackend>,
    init_com: bool,
    worker: Mutex<Option<Worker>>,
    listener: Arc<Mutex<Option<Arc<Emit>>>>,
}

impl Default for SystemSpeechModule {
    fn default() -> Self {
        Self::with_backend(Arc::new(WinRtSpeechBackend), true)
    }
}

impl SystemSpeechModule {
    fn with_backend(backend: Arc<dyn SpeechBackend>, init_com: bool) -> Self {
        Self {
            backend,
            init_com,
            worker: Mutex::new(None),
            listener: Arc::new(Mutex::new(None)),
        }
    }

    fn ensure_worker_and_send(&self, command: Command) -> Result<(), ModuleError> {
        let mut guard = self.worker.lock().unwrap();
        if guard.is_none() {
            let (tx, rx) = mpsc::channel();
            let backend = self.backend.clone();
            let listener = self.listener.clone();
            let init_com = self.init_com;
            let worker_tx = tx.clone();
            let handle = std::thread::Builder::new()
                .name("SystemSpeech".into())
                .spawn(move || run_worker(rx, worker_tx, backend, listener, init_com))
                .map_err(|e| ModuleError::new("E_SPEECH", e.to_string()))?;
            *guard = Some(Worker {
                tx,
                handle: Some(handle),
            });
        }
        guard
            .as_ref()
            .unwrap()
            .tx
            .send(command)
            .map_err(|_| ModuleError::new("E_SPEECH", "Speech worker stopped"))
    }

    fn send_if_running(&self, command: Command) -> Result<(), ModuleError> {
        let guard = self.worker.lock().unwrap();
        if let Some(worker) = guard.as_ref() {
            let _ = worker.tx.send(command);
        }
        Ok(())
    }

    pub fn release_resources(&self) {
        *self.listener.lock().unwrap() = None;
        *self.worker.lock().unwrap() = None;
    }
}

impl Drop for SystemSpeechModule {
    fn drop(&mut self) {
        self.release_resources();
    }
}

impl SystemSpeechSpec for SystemSpeechModule {
    fn speak(&self, text: String, options: SystemSpeechSpeakOptions) -> Result<(), ModuleError> {
        self.ensure_worker_and_send(Command::Speak { text, options })
    }

    fn pause(&self) -> Result<(), ModuleError> {
        self.send_if_running(Command::Pause)
    }

    fn resume(&self) -> Result<(), ModuleError> {
        self.send_if_running(Command::Resume)
    }

    fn stop(&self) -> Result<(), ModuleError> {
        self.send_if_running(Command::Stop)
    }

    fn get_voices(&self) -> Result<Vec<SystemSpeechVoice>, ModuleError> {
        self.backend
            .all_voices()
            .map_err(|message| ModuleError::new("E_SPEECH", message))
    }

    fn on_event(&self, emit: Box<Emit>) -> Result<Subscription, ModuleError> {
        let emit: Arc<Emit> = emit.into();
        let token = Arc::downgrade(&emit);
        let slot = self.listener.clone();
        *slot.lock().unwrap() = Some(emit);
        Ok(Box::new(move || {
            let mut current = slot.lock().unwrap();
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
    use std::time::{Duration, Instant};

    struct RecordedPlayback {
        request: SpeakRequest,
        notify: Arc<dyn Fn(PlaybackSignal) + Send + Sync>,
        dropped: Arc<AtomicBool>,
    }

    struct FakeHandle {
        id: usize,
        calls: Arc<Mutex<Vec<String>>>,
        dropped: Arc<AtomicBool>,
        pause_error: Option<String>,
        resume_error: Option<String>,
    }

    impl PlaybackHandle for FakeHandle {
        fn pause(&mut self) -> Result<(), String> {
            self.calls.lock().unwrap().push(format!("pause:{}", self.id));
            if let Some(err) = &self.pause_error {
                return Err(err.clone());
            }
            Ok(())
        }

        fn resume(&mut self) -> Result<(), String> {
            self.calls
                .lock()
                .unwrap()
                .push(format!("resume:{}", self.id));
            if let Some(err) = &self.resume_error {
                return Err(err.clone());
            }
            Ok(())
        }

        fn stop(&mut self) {
            self.calls.lock().unwrap().push(format!("stop:{}", self.id));
        }
    }

    impl Drop for FakeHandle {
        fn drop(&mut self) {
            self.dropped.store(true, Ordering::Release);
        }
    }

    struct FakePrepared {
        request: SpeakRequest,
        playbacks: Arc<Mutex<Vec<RecordedPlayback>>>,
        calls: Arc<Mutex<Vec<String>>>,
        pause_error: Option<String>,
        dropped: Arc<AtomicBool>,
    }

    impl Drop for FakePrepared {
        fn drop(&mut self) {
            self.dropped.store(true, Ordering::Release);
        }
    }

    impl PreparedSpeech for FakePrepared {
        fn play(
            self: Box<Self>,
            notify: Arc<dyn Fn(PlaybackSignal) + Send + Sync>,
        ) -> Result<Box<dyn PlaybackHandle>, String> {
            let mut list = self.playbacks.lock().unwrap();
            let id = list.len() + 1;
            let dropped = Arc::new(AtomicBool::new(false));
            self.calls
                .lock()
                .unwrap()
                .push(format!("start:{id}:{}", self.request.text));
            list.push(RecordedPlayback {
                request: self.request.clone(),
                notify,
                dropped: dropped.clone(),
            });
            Ok(Box::new(FakeHandle {
                id,
                calls: self.calls.clone(),
                dropped,
                pause_error: self.pause_error.clone(),
                resume_error: None,
            }))
        }
    }

    struct FakeBackend {
        voices: Mutex<Result<Vec<SystemSpeechVoice>, String>>,
        playbacks: Arc<Mutex<Vec<RecordedPlayback>>>,
        calls: Arc<Mutex<Vec<String>>>,
        start_error: Mutex<Option<String>>,
        pause_error: Mutex<Option<String>>,
    }

    impl FakeBackend {
        fn new(voices: Vec<SystemSpeechVoice>) -> Arc<Self> {
            Arc::new(Self {
                voices: Mutex::new(Ok(voices)),
                playbacks: Arc::new(Mutex::new(Vec::new())),
                calls: Arc::new(Mutex::new(Vec::new())),
                start_error: Mutex::new(None),
                pause_error: Mutex::new(None),
            })
        }
    }

    impl SpeechBackend for FakeBackend {
        fn all_voices(&self) -> Result<Vec<SystemSpeechVoice>, String> {
            self.voices.lock().unwrap().clone().map(dedupe_voices)
        }

        fn synthesize(
            &self,
            request: SpeakRequest,
            canceled: Arc<AtomicBool>,
        ) -> Result<Option<Box<dyn PreparedSpeech>>, String> {
            if canceled.load(Ordering::Acquire) {
                return Ok(None);
            }
            if let Some(err) = self.start_error.lock().unwrap().clone() {
                return Err(err);
            }
            Ok(Some(Box::new(FakePrepared {
                request,
                playbacks: self.playbacks.clone(),
                calls: self.calls.clone(),
                pause_error: self.pause_error.lock().unwrap().clone(),
                dropped: Arc::new(AtomicBool::new(false)),
            })))
        }
    }

    fn subscribe(module: &SystemSpeechModule) -> (Subscription, Receiver<SystemSpeechEvent>) {
        let (tx, rx) = mpsc::channel();
        let sub = module
            .on_event(Box::new(move |event| {
                let _ = tx.send(event);
            }))
            .unwrap();
        (sub, rx)
    }

    fn recv(rx: &Receiver<SystemSpeechEvent>) -> SystemSpeechEvent {
        rx.recv_timeout(Duration::from_secs(2))
            .expect("expected SystemSpeechEvent")
    }

    fn wait_for(predicate: impl Fn() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(2);
        while !predicate() {
            assert!(Instant::now() < deadline, "timed out waiting for condition");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn sample_voices() -> Vec<SystemSpeechVoice> {
        vec![
            SystemSpeechVoice {
                identifier: "HKEY_DAVID".into(),
                name: "Microsoft David".into(),
                language: "en-US".into(),
                quality: "Default".into(),
            },
            SystemSpeechVoice {
                identifier: "HKEY_HORTENSE".into(),
                name: "Microsoft Hortense".into(),
                language: "fr-FR".into(),
                quality: "Default".into(),
            },
            SystemSpeechVoice {
                identifier: "HKEY_HEAMI".into(),
                name: "Microsoft Heami".into(),
                language: "ko-KR".into(),
                quality: "Default".into(),
            },
        ]
    }

    #[test]
    fn pure_helpers_normalize_rates_select_voices_and_clamp_boundaries() {
        assert_eq!(normalize_speaking_rate(None), 1.0);
        assert_eq!(normalize_speaking_rate(Some(f64::NAN)), 1.0);
        assert_eq!(normalize_speaking_rate(Some(-1.0)), 1.0);
        assert_eq!(normalize_speaking_rate(Some(0.1)), 0.5);
        assert_eq!(normalize_speaking_rate(Some(1.5)), 1.5);
        assert_eq!(normalize_speaking_rate(Some(12.0)), 6.0);

        let voices = sample_voices();
        assert_eq!(select_voice_index(&voices, Some("HKEY_HEAMI"), None), Some(2));
        assert_eq!(
            select_voice_index(&voices, Some("Microsoft David"), None),
            Some(0)
        );
        assert_eq!(
            select_voice_index(&voices, Some("missing"), Some("fr-CA")),
            Some(1)
        );
        assert_eq!(select_voice_index(&voices, None, Some("auto")), None);
        assert_eq!(select_voice_index(&voices, None, Some("de-DE")), None);

        assert_eq!(clamp_char_index(-5, 10), 0);
        assert_eq!(clamp_char_index(4, 10), 4);
        assert_eq!(clamp_char_index(50, 10), 10);

        let deduped = dedupe_voices(vec![
            voices[0].clone(),
            voices[0].clone(),
            SystemSpeechVoice {
                identifier: String::new(),
                name: String::new(),
                language: "en-US".into(),
                quality: String::new(),
            },
        ]);
        assert_eq!(deduped.len(), 1);
    }

    #[test]
    fn idle_controls_do_not_spawn_worker_or_touch_backend() {
        let backend = FakeBackend::new(sample_voices());
        let module = SystemSpeechModule::with_backend(backend.clone(), false);
        module.stop().unwrap();
        module.pause().unwrap();
        module.resume().unwrap();
        assert!(module.worker.lock().unwrap().is_none());
        assert!(backend.calls.lock().unwrap().is_empty());
        assert_eq!(module.get_voices().unwrap().len(), 3);
    }

    #[test]
    fn speaks_emits_boundaries_pauses_resumes_and_completes() {
        let backend = FakeBackend::new(sample_voices());
        let module = SystemSpeechModule::with_backend(backend.clone(), false);
        let (unsub, rx) = subscribe(&module);

        module
            .speak(
                "Hello brave world".into(),
                SystemSpeechSpeakOptions {
                    utteranceId: "u1".into(),
                    voice: Some("HKEY_DAVID".into()),
                    language: Some("en-US".into()),
                    rate: Some(1.75),
                    useApplicationAudioSession: Some(true),
                },
            )
            .unwrap();
        let start = recv(&rx);
        assert_eq!(start.utteranceId, "u1");
        assert_eq!(start.kind, SystemSpeechEventKind::Start);

        let notify = {
            let playbacks = backend.playbacks.lock().unwrap();
            assert_eq!(playbacks[0].request.rate, 1.75);
            assert_eq!(playbacks[0].request.voice_id.as_deref(), Some("HKEY_DAVID"));
            playbacks[0].notify.clone()
        };

        notify(PlaybackSignal::Boundary(6));
        let boundary = recv(&rx);
        assert_eq!(boundary.kind, SystemSpeechEventKind::Boundary);
        assert_eq!(boundary.charIndex, Some(6));

        module.pause().unwrap();
        module.pause().unwrap(); // redundant pause is a no-op
        module.resume().unwrap();
        module.resume().unwrap(); // redundant resume is a no-op
        notify(PlaybackSignal::Ended);
        let done = recv(&rx);
        assert_eq!(done.kind, SystemSpeechEventKind::Done);

        wait_for(|| backend.playbacks.lock().unwrap()[0].dropped.load(Ordering::Acquire));
        assert_eq!(
            *backend.calls.lock().unwrap(),
            vec!["start:1:Hello brave world", "pause:1", "resume:1"]
        );
        unsub();
    }

    #[test]
    fn replacing_and_stopping_guards_stale_events_and_handles_empty_text() {
        let backend = FakeBackend::new(sample_voices());
        let module = SystemSpeechModule::with_backend(backend.clone(), false);
        let (unsub, rx) = subscribe(&module);

        module
            .speak(
                "First".into(),
                SystemSpeechSpeakOptions {
                    utteranceId: "u1".into(),
                    voice: None,
                    language: None,
                    rate: None,
                    useApplicationAudioSession: None,
                },
            )
            .unwrap();
        assert_eq!(recv(&rx).kind, SystemSpeechEventKind::Start);
        let first_notify = backend.playbacks.lock().unwrap()[0].notify.clone();

        module
            .speak(
                "Second".into(),
                SystemSpeechSpeakOptions {
                    utteranceId: "u2".into(),
                    voice: None,
                    language: None,
                    rate: None,
                    useApplicationAudioSession: None,
                },
            )
            .unwrap();
        let stopped = recv(&rx);
        assert_eq!(stopped.utteranceId, "u1");
        assert_eq!(stopped.kind, SystemSpeechEventKind::Stopped);
        let started2 = recv(&rx);
        assert_eq!(started2.utteranceId, "u2");
        assert_eq!(started2.kind, SystemSpeechEventKind::Start);

        // Stale boundary, failure, and end from first utterance must all be ignored.
        first_notify(PlaybackSignal::Boundary(2));
        first_notify(PlaybackSignal::Failed("stale error".into()));
        first_notify(PlaybackSignal::Ended);

        let second_notify = backend.playbacks.lock().unwrap()[1].notify.clone();
        module.stop().unwrap();
        let stopped2 = recv(&rx);
        assert_eq!(stopped2.utteranceId, "u2");
        assert_eq!(stopped2.kind, SystemSpeechEventKind::Stopped);
        second_notify(PlaybackSignal::Boundary(1));
        second_notify(PlaybackSignal::Ended);

        // Empty text completes immediately without calling backend.start_playback.
        module
            .speak(
                String::new(),
                SystemSpeechSpeakOptions {
                    utteranceId: "u3".into(),
                    voice: None,
                    language: None,
                    rate: None,
                    useApplicationAudioSession: None,
                },
            )
            .unwrap();
        let empty_done = recv(&rx);
        assert_eq!(empty_done.utteranceId, "u3");
        assert_eq!(empty_done.kind, SystemSpeechEventKind::Done);
        assert_eq!(backend.playbacks.lock().unwrap().len(), 2);
        unsub();
    }

    #[test]
    fn reports_start_and_playback_errors_and_releases_resources_cleanly() {
        let backend = FakeBackend::new(sample_voices());
        let module = SystemSpeechModule::with_backend(backend.clone(), false);
        let (old_unsub, _old_rx) = subscribe(&module);
        let (unsub, rx) = subscribe(&module);
        // Canceling an older subscription must not drop the newer subscription.
        old_unsub();

        *backend.start_error.lock().unwrap() = Some("No speech voices".into());
        module
            .speak(
                "Fail start".into(),
                SystemSpeechSpeakOptions {
                    utteranceId: "e1".into(),
                    voice: None,
                    language: None,
                    rate: None,
                    useApplicationAudioSession: None,
                },
            )
            .unwrap();
        let err1 = recv(&rx);
        assert_eq!(err1.utteranceId, "e1");
        assert_eq!(err1.kind, SystemSpeechEventKind::Error);
        assert_eq!(err1.error.as_deref(), Some("No speech voices"));

        *backend.start_error.lock().unwrap() = None;
        module
            .speak(
                "Fail mid-stream".into(),
                SystemSpeechSpeakOptions {
                    utteranceId: "e2".into(),
                    voice: None,
                    language: None,
                    rate: None,
                    useApplicationAudioSession: None,
                },
            )
            .unwrap();
        assert_eq!(recv(&rx).kind, SystemSpeechEventKind::Start);
        let notify = backend.playbacks.lock().unwrap()[0].notify.clone();
        notify(PlaybackSignal::Failed("Device lost".into()));
        let err2 = recv(&rx);
        assert_eq!(err2.utteranceId, "e2");
        assert_eq!(err2.kind, SystemSpeechEventKind::Error);
        assert_eq!(err2.error.as_deref(), Some("Device lost"));

        // Active playback is stopped and dropped on release_resources().
        module
            .speak(
                "Active before release".into(),
                SystemSpeechSpeakOptions {
                    utteranceId: "e3".into(),
                    voice: None,
                    language: None,
                    rate: None,
                    useApplicationAudioSession: None,
                },
            )
            .unwrap();
        assert_eq!(recv(&rx).kind, SystemSpeechEventKind::Start);
        module.release_resources();
        assert!(backend.playbacks.lock().unwrap()[1].dropped.load(Ordering::Acquire));
        assert!(backend.calls.lock().unwrap().contains(&"stop:2".to_string()));
        unsub();
    }

    #[test]
    fn plugin_member_dispatch_decodes_options_and_encodes_voices() {
        let backend = FakeBackend::new(sample_voices());
        let plugin = system_speech_module(SystemSpeechModule::with_backend(backend.clone(), false));
        let voices = plugin.invoke_async("getVoices", &[]).unwrap();
        assert_eq!(voices.as_array().unwrap().len(), 3);
        assert_eq!(voices[0]["identifier"], "HKEY_DAVID");
        plugin
            .invoke(
                "speak",
                &[
                    serde_json::json!("Hi"),
                    serde_json::json!({ "utteranceId": "j1", "rate": 1.25 }),
                ],
            )
            .unwrap();
        wait_for(|| backend.playbacks.lock().unwrap().len() == 1);
        assert_eq!(backend.playbacks.lock().unwrap()[0].request.rate, 1.25);
        plugin.invoke("stop", &[]).unwrap();
        wait_for(|| backend.playbacks.lock().unwrap()[0].dropped.load(Ordering::Acquire));
    }

    struct BlockingSynthBackend {
        blocked_text: String,
        entered_tx: Mutex<Option<Sender<()>>>,
        release_rx: Mutex<Option<Receiver<()>>>,
        observed_canceled_after_unblock: Arc<AtomicBool>,
        blocked_prepared_dropped: Arc<AtomicBool>,
        playbacks: Arc<Mutex<Vec<RecordedPlayback>>>,
        calls: Arc<Mutex<Vec<String>>>,
    }

    impl BlockingSynthBackend {
        fn new(blocked_text: &str) -> (Arc<Self>, Receiver<()>, Sender<()>) {
            let (entered_tx, entered_rx) = mpsc::channel();
            let (release_tx, release_rx) = mpsc::channel();
            let backend = Arc::new(Self {
                blocked_text: blocked_text.into(),
                entered_tx: Mutex::new(Some(entered_tx)),
                release_rx: Mutex::new(Some(release_rx)),
                observed_canceled_after_unblock: Arc::new(AtomicBool::new(false)),
                blocked_prepared_dropped: Arc::new(AtomicBool::new(false)),
                playbacks: Arc::new(Mutex::new(Vec::new())),
                calls: Arc::new(Mutex::new(Vec::new())),
            });
            (backend, entered_rx, release_tx)
        }
    }

    impl SpeechBackend for BlockingSynthBackend {
        fn all_voices(&self) -> Result<Vec<SystemSpeechVoice>, String> {
            Ok(sample_voices())
        }

        fn synthesize(
            &self,
            request: SpeakRequest,
            canceled: Arc<AtomicBool>,
        ) -> Result<Option<Box<dyn PreparedSpeech>>, String> {
            let is_blocked = request.text == self.blocked_text;
            if is_blocked {
                if let Some(tx) = self.entered_tx.lock().unwrap().take() {
                    let _ = tx.send(());
                }
                if let Some(rx) = self.release_rx.lock().unwrap().take() {
                    let _ = rx.recv_timeout(Duration::from_secs(5));
                }
                self.observed_canceled_after_unblock
                    .store(canceled.load(Ordering::Acquire), Ordering::Release);
            }
            // Deliberately return Some(PreparedSpeech) even when canceled to prove the worker
            // drops late completions without ever invoking play().
            Ok(Some(Box::new(FakePrepared {
                request,
                playbacks: self.playbacks.clone(),
                calls: self.calls.clone(),
                pause_error: None,
                dropped: if is_blocked {
                    self.blocked_prepared_dropped.clone()
                } else {
                    Arc::new(AtomicBool::new(false))
                },
            })))
        }
    }

    fn plain_opts(id: &str) -> SystemSpeechSpeakOptions {
        SystemSpeechSpeakOptions {
            utteranceId: id.into(),
            voice: None,
            language: None,
            rate: None,
            useApplicationAudioSession: None,
        }
    }

    #[test]
    fn repeated_real_os_get_voices_survives_across_calls_and_worker_threads() {
        let module = Arc::new(SystemSpeechModule::default());
        let first = module.get_voices().expect("first OS get_voices");
        let second = module.get_voices().expect("second OS get_voices");
        assert_eq!(first, second);
        for _ in 0..3 {
            let m = module.clone();
            let voices = std::thread::spawn(move || m.get_voices())
                .join()
                .unwrap()
                .expect("worker OS get_voices");
            assert_eq!(voices, first);
        }
        module.release_resources();
        let after_release = module.get_voices().expect("OS get_voices after release_resources");
        assert_eq!(after_release, first);
    }

    #[test]
    fn stop_during_blocked_synthesis_cancels_immediately_and_never_plays_late_completion() {
        let (backend, entered_rx, release_tx) = BlockingSynthBackend::new("slow");
        let module = SystemSpeechModule::with_backend(backend.clone(), false);
        let (unsub, rx) = subscribe(&module);

        module.speak("slow".into(), plain_opts("s1")).unwrap();
        entered_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("synthesis started");

        module.stop().unwrap();
        let stopped = recv(&rx);
        assert_eq!(stopped.utteranceId, "s1");
        assert_eq!(stopped.kind, SystemSpeechEventKind::Stopped);

        // Unblock late synthesis completion: canceled utterance must never start playing.
        release_tx.send(()).unwrap();
        wait_for(|| backend.blocked_prepared_dropped.load(Ordering::Acquire));
        assert!(backend.observed_canceled_after_unblock.load(Ordering::Acquire));
        assert!(backend.playbacks.lock().unwrap().is_empty());
        assert!(backend.calls.lock().unwrap().is_empty());
        assert!(rx.recv_timeout(Duration::from_millis(80)).is_err());
        unsub();
    }

    #[test]
    fn replacement_during_blocked_synthesis_plays_only_newer_utterance() {
        let (backend, entered_rx, release_tx) = BlockingSynthBackend::new("slow-first");
        let module = SystemSpeechModule::with_backend(backend.clone(), false);
        let (unsub, rx) = subscribe(&module);

        module.speak("slow-first".into(), plain_opts("r1")).unwrap();
        entered_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("first synthesis started");

        // Replace while first synthesis is still blocked: r1 stops immediately and r2 plays.
        module.speak("fast-second".into(), plain_opts("r2")).unwrap();
        let stopped = recv(&rx);
        assert_eq!(stopped.utteranceId, "r1");
        assert_eq!(stopped.kind, SystemSpeechEventKind::Stopped);
        let started = recv(&rx);
        assert_eq!(started.utteranceId, "r2");
        assert_eq!(started.kind, SystemSpeechEventKind::Start);

        // Unblock first synthesis: its late PreparedSpeech must be dropped without disturbing r2.
        release_tx.send(()).unwrap();
        wait_for(|| backend.blocked_prepared_dropped.load(Ordering::Acquire));
        assert_eq!(*backend.calls.lock().unwrap(), vec!["start:1:fast-second"]);

        let notify_r2 = backend.playbacks.lock().unwrap()[0].notify.clone();
        notify_r2(PlaybackSignal::Ended);
        let done = recv(&rx);
        assert_eq!(done.utteranceId, "r2");
        assert_eq!(done.kind, SystemSpeechEventKind::Done);
        unsub();
    }

    #[test]
    fn release_resources_during_blocked_synthesis_tears_down_worker_without_deadlock_and_never_plays() {
        let (backend, entered_rx, release_tx) = BlockingSynthBackend::new("blocked-teardown");
        let module = SystemSpeechModule::with_backend(backend.clone(), false);

        module.speak("blocked-teardown".into(), plain_opts("t1")).unwrap();
        entered_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("synthesis started");

        // release_resources must return immediately even while synthesis is blocked.
        let started_release = Instant::now();
        module.release_resources();
        assert!(started_release.elapsed() < Duration::from_secs(1));
        assert!(module.worker.lock().unwrap().is_none());

        // When the detached synthesis eventually completes, it drops PreparedSpeech and never plays.
        release_tx.send(()).unwrap();
        wait_for(|| backend.blocked_prepared_dropped.load(Ordering::Acquire));
        assert!(backend.observed_canceled_after_unblock.load(Ordering::Acquire));
        assert!(backend.playbacks.lock().unwrap().is_empty());
    }

    #[test]
    fn pause_during_blocked_synthesis_holds_prepared_speech_until_resume() {
        let (backend, entered_rx, release_tx) = BlockingSynthBackend::new("paused-synth");
        let module = SystemSpeechModule::with_backend(backend.clone(), false);
        let (unsub, rx) = subscribe(&module);

        module.speak("paused-synth".into(), plain_opts("p1")).unwrap();
        entered_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("synthesis started");

        module.pause().unwrap();
        release_tx.send(()).unwrap();

        // While paused, prepared speech must not start playing.
        assert!(rx.recv_timeout(Duration::from_millis(80)).is_err());
        assert!(backend.playbacks.lock().unwrap().is_empty());

        // Resuming plays the prepared speech and emits Start.
        module.resume().unwrap();
        let start = recv(&rx);
        assert_eq!(start.utteranceId, "p1");
        assert_eq!(start.kind, SystemSpeechEventKind::Start);
        assert_eq!(*backend.calls.lock().unwrap(), vec!["start:1:paused-synth"]);
        unsub();
    }
}
