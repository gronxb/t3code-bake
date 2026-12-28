use crate::attachment_audio_spec::*;
use bake_runtime::modules::{ModuleError, Subscription};
use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{self, Receiver, Sender},
    },
    time::{Duration, Instant},
};
use windows::{
    Foundation::{TimeSpan, TypedEventHandler, Uri},
    Media::{
        Core::MediaSource,
        MediaPlaybackStatus, MediaPlaybackType,
        Playback::{MediaPlaybackSession, MediaPlaybackState, MediaPlayer},
        SystemMediaTransportControls as Controls, SystemMediaTransportControlsButton as Button,
        SystemMediaTransportControlsButtonPressedEventArgs as ButtonArgs,
    },
    Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize},
    core::{HSTRING, Result as WinResult},
};

static NEXT: AtomicU64 = AtomicU64::new(1);
type Emit = Box<dyn Fn(PlaybackUpdate) + Send + Sync>;
type Remote = dyn Fn(RemotePlaybackCommand) + Send + Sync;
type Message = (u64, Action);
enum Action {
    Open(String, f64),
    Play(f64, f64),
    Pause(f64),
    Rate(f64),
    Seek(f64, f64),
    Controls(Option<(LockScreenMetadata, std::sync::Weak<Remote>)>),
    Dispose,
    Ready,
    Changed,
    Seeked,
    Ended,
    Failed,
    Quit,
}

struct Session {
    tx: Sender<Message>,
    live: Arc<AtomicBool>,
}
impl Drop for Session {
    fn drop(&mut self) {
        self.live.store(false, Ordering::Release);
        let _ = self.tx.send((0, Action::Quit));
    }
}

#[derive(Default)]
pub struct AttachmentAudioModule {
    session: Arc<Mutex<Option<Session>>>,
    remote: Arc<Mutex<Option<Arc<Remote>>>>,
}

impl AttachmentAudioModule {
    fn post(&self, id: f64, action: Action) -> Result<(), ModuleError> {
        let state = self.session.lock().unwrap();
        if let Some(session) = state.as_ref() {
            session
                .tx
                .send((id as u64, action))
                .map_err(|_| ModuleError::new("E_PLAYBACK", "Audio thread stopped"))?;
        }
        Ok(())
    }
}

impl AttachmentAudioSpec for AttachmentAudioModule {
    fn on_status(&self, emit: Emit) -> Result<Subscription, ModuleError> {
        let (tx, rx) = mpsc::channel();
        let live = Arc::new(AtomicBool::new(true));
        let session = Session {
            tx: tx.clone(),
            live: live.clone(),
        };
        let running = live.clone();
        std::thread::Builder::new()
            .name("AttachmentAudio".into())
            .spawn(move || run(rx, tx, running, emit))
            .map_err(|e| ModuleError::new("E_PLAYBACK", e.to_string()))?;
        let state = self.session.clone();
        *state.lock().unwrap() = Some(session);
        Ok(Box::new(move || {
            let mut current = state.lock().unwrap();
            if current
                .as_ref()
                .is_some_and(|s| Arc::ptr_eq(&live, &s.live))
            {
                *current = None;
            }
        }))
    }

    fn on_remote(&self, emit: Box<Remote>) -> Result<Subscription, ModuleError> {
        let emit: Arc<Remote> = emit.into();
        let token = Arc::downgrade(&emit);
        let channel = self.remote.clone();
        *channel.lock().unwrap() = Some(emit);
        Ok(Box::new(move || {
            let mut current = channel.lock().unwrap();
            if current
                .as_ref()
                .is_some_and(|e| Arc::downgrade(e).ptr_eq(&token))
            {
                *current = None;
            }
        }))
    }
    fn lock_screen(
        &self,
        id: f64,
        active: bool,
        metadata: LockScreenMetadata,
    ) -> Result<(), ModuleError> {
        let listener = self.remote.lock().unwrap().as_ref().map(Arc::downgrade);
        self.post(
            id,
            Action::Controls(listener.filter(|_| active).map(|emit| (metadata, emit))),
        )
    }
    fn load(&self, uri: String, interval_ms: f64) -> Result<f64, ModuleError> {
        let id = NEXT.fetch_add(1, Ordering::Relaxed) as f64;
        self.post(id, Action::Open(uri, interval_ms))?;
        Ok(id)
    }
    fn play(&self, source_id: f64, speed: f64, revision: f64) -> Result<(), ModuleError> {
        self.post(source_id, Action::Play(speed, revision))
    }
    fn pause(&self, source_id: f64, revision: f64) -> Result<(), ModuleError> {
        self.post(source_id, Action::Pause(revision))
    }
    fn rate(&self, source_id: f64, speed: f64) -> Result<(), ModuleError> {
        self.post(source_id, Action::Rate(speed))
    }
    fn seek(&self, source_id: f64, seconds: f64, revision: f64) -> Result<(), ModuleError> {
        self.post(source_id, Action::Seek(seconds, revision))
    }
    fn dispose(&self, source_id: f64) -> Result<(), ModuleError> {
        self.post(source_id, Action::Dispose)
    }
}

// WinRT callbacks only enqueue. Commands, deadlines and reports share one ordered owner.
fn run(rx: Receiver<Message>, tx: Sender<Message>, live: Arc<AtomicBool>, emit: Emit) {
    // This fresh thread owns its MTA initialization until all COM objects are released.
    let initialized = unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.is_ok();
    let mut tracks = HashMap::<u64, Track>::new();
    let send = |update| {
        if live.load(Ordering::Acquire) {
            emit(update)
        }
    };
    while live.load(Ordering::Acquire) {
        let next = tracks.values().filter_map(Track::wake).min();
        let message = match next {
            Some(time) => rx
                .recv_timeout(time.saturating_duration_since(Instant::now()))
                .ok(),
            None => rx.recv().ok(),
        };
        if let Some((id, action)) = message {
            match action {
                Action::Quit => break,
                Action::Dispose => {
                    tracks.remove(&id);
                }
                Action::Open(address, interval) => {
                    let opened = initialized
                        .then(|| Track::open(id, &address, interval, &tx).ok())
                        .flatten();
                    if let Some(track) = opened {
                        tracks.insert(id, track);
                    } else {
                        send(initial(id, true));
                    }
                }
                other => {
                    if let Some(track) = tracks.get_mut(&id)
                        && track.accept(other).is_err()
                    {
                        track.update.failed = true;
                    }
                }
            }
        }
        let now = Instant::now();
        tracks.retain(|_, track| {
            if track.timeout.is_some_and(|t| now >= t) {
                track.update.failed = true;
            }
            if track.update.failed || track.dirty || track.tick.is_some_and(|t| now >= t) {
                if !track.update.failed && track.refresh(now).is_err() {
                    track.update.failed = true;
                }
                if track.update.failed {
                    track.update.playing = false;
                    track.update.prepared = false;
                    track.update.buffering = false;
                }
                send(track.update.clone());
                track.dirty = false;
            }
            !track.update.failed
        });
    }
    drop(tracks);
    if initialized {
        unsafe { RoUninitialize() };
    }
}

fn initial(id: u64, failed: bool) -> PlaybackUpdate {
    PlaybackUpdate {
        sourceId: id as f64,
        revision: 0.,
        completedSeek: 0.,
        position: 0.,
        duration: 0.,
        prepared: false,
        playing: false,
        buffering: false,
        finished: false,
        interrupted: false,
        failed,
    }
}

struct Transport {
    controls: Controls,
    published: Option<bool>,
    token: i64,
}
impl Drop for Transport {
    fn drop(&mut self) {
        let _ = self.controls.RemoveButtonPressed(self.token);
        let _ = self.controls.SetIsEnabled(false);
    }
}

impl Transport {
    fn attach(
        player: &MediaPlayer,
        id: f64,
        metadata: LockScreenMetadata,
        emit: std::sync::Weak<Remote>,
    ) -> WinResult<Self> {
        // Leave ordinary attachment players untouched. Only a lock screen owner routes
        // transport buttons back through the app's revision queue.
        player.CommandManager()?.SetIsEnabled(false)?;
        let controls = player.SystemMediaTransportControls()?;
        let updater = controls.DisplayUpdater()?;
        updater.SetType(MediaPlaybackType::Music)?;
        let music = updater.MusicProperties()?;
        music.SetTitle(&HSTRING::from(metadata.title))?;
        music.SetArtist(&HSTRING::from(metadata.artist))?;
        updater.Update()?;
        controls.SetIsPlayEnabled(true)?;
        controls.SetIsPauseEnabled(true)?;
        let token = controls.ButtonPressed(&TypedEventHandler::<Controls, ButtonArgs>::new(
            move |_, args| {
                let Some(emit) = emit.upgrade() else {
                    return Ok(());
                };
                let playing = match args.ok()?.Button()? {
                    Button::Play => true,
                    Button::Pause => false,
                    _ => return Ok(()),
                };
                emit(RemotePlaybackCommand {
                    sourceId: id,
                    playing,
                });
                Ok(())
            },
        ))?;
        let transport = Self {
            controls,
            token,
            published: None,
        };
        transport.controls.SetIsEnabled(true)?;
        Ok(transport)
    }
}

struct Track {
    transport: Option<Transport>,
    player: MediaPlayer,
    source: MediaSource,
    session: MediaPlaybackSession,
    update: PlaybackUpdate,
    requested: bool,
    speed: f64,
    pending: Option<(f64, f64)>,
    seeking: Option<f64>,
    dirty: bool,
    interval: Duration,
    tick: Option<Instant>,
    timeout: Option<Instant>,
}

impl Drop for Track {
    fn drop(&mut self) {
        self.transport = None;
        let _ = self.player.Close();
        let _ = self.source.Close();
    }
}

const TIMEOUT: Duration = Duration::from_secs(30);
const UNITS: f64 = 10_000_000.;

impl Track {
    fn open(id: u64, address: &str, interval: f64, tx: &Sender<Message>) -> WinResult<Self> {
        let uri = Uri::CreateUri(&HSTRING::from(address))?;
        let scheme = uri.SchemeName()?.to_string();
        if !(matches!(scheme.as_str(), "https" | "http")
            || (scheme == "file" && uri.Host()?.is_empty() && address.starts_with("file:///")))
        {
            return Err(windows::core::Error::new(
                windows::core::HRESULT(0x80070057u32 as i32),
                "Unsupported audio source",
            ));
        }
        let source = MediaSource::CreateFromUri(&uri)?;
        let player = MediaPlayer::new()?;
        let session = player.PlaybackSession()?;
        let track = Self {
            transport: None,
            player,
            session,
            source,
            update: initial(id, false),
            requested: false,
            speed: 1.,
            pending: None,
            seeking: None,
            dirty: true,
            interval: Duration::from_millis((interval as u64).clamp(100, 5000)),
            tick: None,
            timeout: Some(Instant::now() + TIMEOUT),
        };
        track.player.SetAutoPlay(false)?;
        macro_rules! listen {
            ($object:expr,$event:ident,$action:ident) => {{
                let sender = tx.clone();
                $object.$event(&TypedEventHandler::new(move |_, _| {
                    let _ = sender.send((id, Action::$action));
                    Ok(())
                }))?;
            }};
        }
        listen!(track.player, MediaOpened, Ready);
        listen!(track.player, MediaEnded, Ended);
        listen!(track.player, MediaFailed, Failed);
        listen!(track.session, SeekCompleted, Seeked);
        listen!(track.session, PlaybackStateChanged, Changed);
        track.player.SetSource(&track.source)?;
        Ok(track)
    }

    fn wake(&self) -> Option<Instant> {
        self.timeout.or(self.tick)
    }

    fn accept(&mut self, action: Action) -> WinResult<()> {
        self.dirty = true;
        match action {
            Action::Ready => {
                self.update.prepared = true;
                self.timeout = None;
                self.update.duration =
                    self.session.NaturalDuration()?.Duration.max(0) as f64 / UNITS;
            }
            Action::Play(speed, revision) => {
                self.speed = speed;
                self.update.revision = revision;
                self.requested = true;
                if self.update.finished {
                    self.update.finished = false;
                    self.pending = Some((0., revision));
                }
            }
            Action::Controls(request) => {
                self.transport = None;
                // System media integration is optional on Windows editions without SMTC.
                if let Some((metadata, emit)) = request {
                    self.transport =
                        Transport::attach(&self.player, self.update.sourceId, metadata, emit).ok();
                }
                return Ok(());
            }
            Action::Rate(speed) => {
                self.speed = speed;
                if self.requested && self.update.prepared && self.seeking.is_none() {
                    self.session.SetPlaybackRate(speed)?;
                }
                return Ok(());
            }
            Action::Pause(revision) => {
                self.update.revision = revision;
                self.requested = false;
                if self.update.prepared {
                    self.player.Pause()?;
                }
                return Ok(());
            }
            Action::Seek(seconds, revision) => {
                self.update.revision = revision;
                self.update.finished = false;
                self.pending = Some((seconds.max(0.), revision));
            }
            Action::Seeked => {
                let Some(ticket) = self.seeking.take() else {
                    return Ok(());
                };
                self.update.completedSeek = ticket;
                self.timeout = None;
            }
            Action::Ended => {
                if self.seeking.is_none() && self.pending.is_none() && self.requested {
                    self.update.finished = true;
                    self.requested = false;
                }
                return Ok(());
            }
            Action::Failed => {
                self.update.failed = true;
                return Ok(());
            }
            _ => return Ok(()),
        }
        if !self.update.prepared || self.seeking.is_some() {
            return Ok(());
        }
        // Only one seek can own the next completion. A newer pending target supersedes earlier ones.
        if let Some((seconds, ticket)) = self.pending.take() {
            let target = if self.update.duration > 0. {
                seconds.min(self.update.duration)
            } else {
                seconds
            };
            let position = TimeSpan {
                Duration: (target * UNITS) as i64,
            };
            self.player.Pause()?;
            if self.session.Position()?.Duration != position.Duration {
                self.seeking = Some(ticket);
                self.timeout = Some(Instant::now() + TIMEOUT);
                self.session.SetPosition(position)?;
                return Ok(());
            }
            self.update.completedSeek = ticket;
        }
        if self.requested {
            self.session.SetPlaybackRate(self.speed)?;
            self.player.Play()?;
        }
        Ok(())
    }

    fn refresh(&mut self, now: Instant) -> WinResult<()> {
        let ready = self.update.prepared && self.seeking.is_none();
        self.update.playing =
            ready && self.requested && self.session.PlaybackState()? == MediaPlaybackState::Playing;
        self.update.buffering = self.requested && !self.update.playing;
        if self.update.prepared {
            self.update.position = self.session.Position()?.Duration.max(0) as f64 / UNITS;
            self.update.duration = self.session.NaturalDuration()?.Duration.max(0) as f64 / UNITS;
        }
        if let Some(transport) = &mut self.transport
            && transport.published != Some(self.update.playing)
        {
            let state = if self.update.playing {
                MediaPlaybackStatus::Playing
            } else {
                MediaPlaybackStatus::Paused
            };
            if transport.controls.SetPlaybackStatus(state).is_ok() {
                transport.published = Some(self.update.playing);
            }
        }
        self.tick = (ready && self.requested).then_some(now + self.interval);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Silence(std::path::PathBuf);
    impl Silence {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!(
                "attachment audio {} {}.wav",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            let mut wav = b"RIFF".to_vec();
            wav.extend(64036u32.to_le_bytes());
            wav.extend(b"WAVEfmt ");
            wav.extend(16u32.to_le_bytes());
            wav.extend([1, 0, 1, 0]);
            wav.extend(16000u32.to_le_bytes());
            wav.extend(32000u32.to_le_bytes());
            wav.extend([2, 0, 16, 0]);
            wav.extend(b"data");
            wav.extend(64000u32.to_le_bytes());
            wav.resize(64044, 0);
            std::fs::write(&path, wav).unwrap();
            Self(path)
        }
        fn uri(&self) -> String {
            format!(
                "file:///{}",
                self.0
                    .to_str()
                    .unwrap()
                    .replace('\\', "/")
                    .replace(' ', "%20")
            )
        }
    }
    impl Drop for Silence {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }

    fn listen(module: &AttachmentAudioModule) -> (Subscription, Receiver<PlaybackUpdate>) {
        let (tx, rx) = mpsc::channel();
        let sub = module
            .on_status(Box::new(move |event| {
                let _ = tx.send(event);
            }))
            .unwrap();
        (sub, rx)
    }
    fn until(
        rx: &Receiver<PlaybackUpdate>,
        predicate: impl Fn(&PlaybackUpdate) -> bool,
    ) -> PlaybackUpdate {
        let limit = Instant::now() + Duration::from_secs(8);
        let mut last = None;
        loop {
            let update = rx
                .recv_timeout(limit.saturating_duration_since(Instant::now()))
                .unwrap_or_else(|e| panic!("{e}: last {last:?}"));
            if predicate(&update) {
                return update;
            }
            assert!(!update.failed, "{update:?}");
            last = Some(update);
        }
    }

    #[test]
    fn remote_subscription_does_not_revive_or_cancel_another_owner() {
        let module = AttachmentAudioModule::default();
        let (tx, rx) = mpsc::channel();
        let first = module
            .on_remote(Box::new(|_| panic!("old remote")))
            .unwrap();
        let stale = Arc::downgrade(module.remote.lock().unwrap().as_ref().unwrap());
        let second = module
            .on_remote(Box::new(move |event| tx.send(event).unwrap()))
            .unwrap();
        first();
        assert!(stale.upgrade().is_none());
        let current = Arc::downgrade(module.remote.lock().unwrap().as_ref().unwrap());
        current.upgrade().unwrap()(RemotePlaybackCommand {
            sourceId: 3.,
            playing: true,
        });
        assert_eq!(rx.try_recv().unwrap().sourceId, 3.);
        second();
        assert!(current.upgrade().is_none());
    }

    #[test]
    fn a_windows_player_exposes_and_revokes_its_transport_controls() {
        let file = Silence::new();
        unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.unwrap();
        {
            let (tx, _rx) = mpsc::channel();
            let mut track = Track::open(3, &file.uri(), 100., &tx).unwrap();
            let emit: Arc<Remote> = Arc::new(|_| {});
            let metadata = LockScreenMetadata {
                title: "Chapter".into(),
                artist: "Reader".into(),
            };
            track
                .accept(Action::Controls(Some((metadata, Arc::downgrade(&emit)))))
                .unwrap();
            let controls = track
                .transport
                .as_ref()
                .expect("transport registration")
                .controls
                .clone();
            assert!(controls.IsEnabled().unwrap());
            assert!(controls.IsPlayEnabled().unwrap() && controls.IsPauseEnabled().unwrap());
            let music = controls
                .DisplayUpdater()
                .unwrap()
                .MusicProperties()
                .unwrap();
            assert_eq!(music.Title().unwrap().to_string(), "Chapter");
            assert_eq!(music.Artist().unwrap().to_string(), "Reader");
            track.accept(Action::Controls(None)).unwrap();
            assert!(!controls.IsEnabled().unwrap());
        }
        unsafe { RoUninitialize() };
    }

    #[test]
    fn real_player_seeks_pauses_resumes_and_replays() {
        let file = Silence::new();
        let module = AttachmentAudioModule::default();
        let (cancel, rx) = listen(&module);
        let id = module.load(file.uri(), 100.).unwrap();
        module.seek(id, 1.5, 1.).unwrap();
        module.seek(id, 0.25, 2.).unwrap();
        module.rate(id, 1.5).unwrap();
        let start = until(&rx, |e| e.completedSeek == 2.);
        assert_eq!(start.sourceId, id);
        assert!(!start.playing && start.prepared);
        assert!(
            (start.position - 0.25).abs() < 0.02 && (start.duration - 2.).abs() < 0.02,
            "{start:?}"
        );
        module.play(id, 1., 3.).unwrap();
        until(&rx, |e| e.revision == 3. && e.playing && e.position > 0.3);
        module.pause(id, 4.).unwrap();
        let paused = until(&rx, |e| e.revision == 4. && !e.playing);
        assert!(!paused.finished);
        module.seek(id, 0.8, 5.).unwrap();
        module.seek(id, 1.1, 6.).unwrap();
        let seek = until(&rx, |e| e.completedSeek == 6.);
        assert!(
            !seek.playing && (seek.position - 1.1).abs() < 0.02,
            "{seek:?}"
        );
        module.play(id, 1.5, 7.).unwrap();
        until(&rx, |e| e.revision == 7. && e.finished);
        module.play(id, 1., 8.).unwrap();
        let replay = until(&rx, |e| e.revision == 8. && e.playing);
        assert!(!replay.finished && replay.position < 0.5, "{replay:?}");
        module.dispose(id).unwrap();
        cancel();
        while rx.recv_timeout(Duration::from_secs(3)).is_ok() {}
        assert_eq!(rx.try_recv(), Err(mpsc::TryRecvError::Disconnected));
    }

    #[test]
    fn replacing_a_subscription_isolates_failures_and_old_cancellation() {
        let module = AttachmentAudioModule::default();
        let (old, rx1) = listen(&module);
        let (current, rx) = listen(&module);
        old();
        let bad = module.load("unsupported://bad".into(), 100.).unwrap();
        let valid = Silence::new();
        let second = module.load(valid.uri(), 100.).unwrap();
        assert_ne!(bad, second);
        let failure = until(&rx, |e| e.failed);
        assert_eq!(failure.sourceId, bad);
        assert_eq!(until(&rx, |e| e.prepared).sourceId, second);
        assert_eq!(
            rx1.recv_timeout(Duration::from_secs(2)),
            Err(mpsc::RecvTimeoutError::Disconnected)
        );
        current();
    }
}
