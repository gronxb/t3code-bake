export interface LockScreenMetadata {
  readonly title?: string;
  readonly artist?: string;
  readonly albumTitle?: string;
  readonly album?: string;
  readonly artworkUrl?: string;
}

export interface MediaSessionControls {
  readonly onPlay: () => void;
  readonly onPause: () => void;
  readonly onStop?: () => void;
}

export interface WebMediaSessionHost {
  metadata: MediaMetadata | null;
  playbackState: MediaSessionPlaybackState;
  setActionHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null): void;
}

export interface WebMediaSessionController {
  readonly activeOwner: object | null;
  activate(
    owner: object,
    controls: MediaSessionControls,
    metadata?: LockScreenMetadata,
    playbackState?: MediaSessionPlaybackState,
  ): void;
  setPlaybackState(owner: object, playbackState: MediaSessionPlaybackState): void;
  clear(owner: object): void;
}

const MANAGED_ACTIONS: ReadonlyArray<MediaSessionAction> = ["play", "pause", "stop"];

function defaultSession(): WebMediaSessionHost | null {
  if (typeof navigator === "undefined") return null;
  return navigator.mediaSession ?? null;
}

function defaultCreateMetadata(init: MediaMetadataInit): MediaMetadata | null {
  if (typeof MediaMetadata !== "function") return null;
  return new MediaMetadata(init);
}

function safeSetActionHandler(
  session: WebMediaSessionHost,
  action: MediaSessionAction,
  handler: MediaSessionActionHandler | null,
) {
  try {
    session.setActionHandler(action, handler);
  } catch {
    // Older or partial Media Session implementations reject individual actions (e.g. "stop").
  }
}

function safeSetMetadata(session: WebMediaSessionHost, value: MediaMetadata | null) {
  try {
    session.metadata = value;
  } catch {
    // Ignore hosts that expose a read-only or incompatible metadata property.
  }
}

function safeSetPlaybackState(session: WebMediaSessionHost, state: MediaSessionPlaybackState) {
  try {
    session.playbackState = state;
  } catch {
    // Ignore unsupported playbackState transitions.
  }
}

function buildMetadata(
  metadata: LockScreenMetadata | undefined,
  createMetadata: (init: MediaMetadataInit) => MediaMetadata | null,
): MediaMetadata | null {
  if (!metadata) return null;
  const init: MediaMetadataInit = {};
  if (metadata.title) init.title = metadata.title;
  if (metadata.artist) init.artist = metadata.artist;
  const album = metadata.albumTitle ?? metadata.album;
  if (album) init.album = album;
  if (metadata.artworkUrl) init.artwork = [{ src: metadata.artworkUrl }];
  if (Object.keys(init).length === 0) return null;
  try {
    return createMetadata(init);
  } catch {
    return null;
  }
}

/**
 * Coordinates browser Media Session ownership across web AudioPlayer instances so transferring
 * lock-screen controls never allows a stale player to overwrite or clear the current owner.
 */
export function createWebMediaSessionController(options?: {
  readonly getSession?: () => WebMediaSessionHost | null;
  readonly createMetadata?: (init: MediaMetadataInit) => MediaMetadata | null;
}): WebMediaSessionController {
  const getSession = options?.getSession ?? defaultSession;
  const createMetadata = options?.createMetadata ?? defaultCreateMetadata;
  let currentOwner: object | null = null;

  return {
    get activeOwner() {
      return currentOwner;
    },

    activate(owner, controls, metadata, playbackState = "paused") {
      currentOwner = owner;
      const session = getSession();
      if (!session) return;
      safeSetMetadata(session, buildMetadata(metadata, createMetadata));
      safeSetActionHandler(session, "play", () => {
        if (currentOwner === owner) controls.onPlay();
      });
      safeSetActionHandler(session, "pause", () => {
        if (currentOwner === owner) controls.onPause();
      });
      safeSetActionHandler(
        session,
        "stop",
        controls.onStop
          ? () => {
              if (currentOwner === owner) controls.onStop?.();
            }
          : null,
      );
      safeSetPlaybackState(session, playbackState);
    },

    setPlaybackState(owner, playbackState) {
      if (currentOwner !== owner) return;
      const session = getSession();
      if (!session) return;
      safeSetPlaybackState(session, playbackState);
    },

    clear(owner) {
      if (currentOwner !== owner) return;
      currentOwner = null;
      const session = getSession();
      if (!session) return;
      safeSetMetadata(session, null);
      safeSetPlaybackState(session, "none");
      for (const action of MANAGED_ACTIONS) safeSetActionHandler(session, action, null);
    },
  };
}

export const webMediaSession = createWebMediaSessionController();
