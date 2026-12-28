import {
  createWebSpeechAdapter,
  type WebSpeechHost,
  type WebSpeechUtteranceListeners,
  type WebSpeechUtteranceRequest,
} from "./speech-web-adapter";

export type { SpeechOptions, Voice } from "./speech";

interface BrowserSpeechGlobals {
  readonly speechSynthesis?: SpeechSynthesis;
  readonly SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance;
}

function browserSpeechHost(): WebSpeechHost | null {
  if (typeof globalThis === "undefined") return null;
  let synthesis: SpeechSynthesis | undefined;
  let Utterance: typeof SpeechSynthesisUtterance | undefined;
  try {
    const globals = globalThis as BrowserSpeechGlobals;
    synthesis = globals.speechSynthesis;
    Utterance = globals.SpeechSynthesisUtterance;
  } catch {
    return null;
  }
  if (!synthesis || typeof synthesis.speak !== "function" || typeof Utterance !== "function") {
    return null;
  }
  const speech = synthesis;
  const SpeechUtterance = Utterance;

  return {
    getVoices: () => speech.getVoices(),
    subscribeVoicesChanged:
      typeof speech.addEventListener === "function" &&
      typeof speech.removeEventListener === "function"
        ? (listener) => {
            speech.addEventListener("voiceschanged", listener);
            return () => speech.removeEventListener("voiceschanged", listener);
          }
        : undefined,
    speak(request: WebSpeechUtteranceRequest, listeners: WebSpeechUtteranceListeners) {
      const utterance = new SpeechUtterance(request.text);
      if (request.voice) {
        const voices = speech.getVoices();
        utterance.voice =
          voices.find((voice) => voice.voiceURI === request.voice?.voiceURI) ??
          voices.find((voice) => voice.name === request.voice?.name) ??
          null;
      }
      if (request.lang) utterance.lang = request.lang;
      if (request.rate !== undefined) utterance.rate = request.rate;

      let detached = false;
      utterance.onboundary = (event: SpeechSynthesisEvent) => {
        if (!detached) listeners.onBoundary({ charIndex: event.charIndex, name: event.name });
      };
      utterance.onend = () => {
        if (!detached) listeners.onEnd();
      };
      utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
        if (!detached) listeners.onError({ error: event.error });
      };

      const detach = () => {
        detached = true;
        utterance.onboundary = null;
        utterance.onend = null;
        utterance.onerror = null;
      };

      try {
        speech.speak(utterance);
      } catch (error) {
        detach();
        throw error;
      }
      return { detach };
    },
    cancel: () => speech.cancel(),
    pause: () => speech.pause(),
    resume: () => speech.resume(),
  };
}

const webSpeech = createWebSpeechAdapter({
  getHost: browserSpeechHost,
});

export const { speak, resume, pause, stop, getAvailableVoicesAsync } = webSpeech;
