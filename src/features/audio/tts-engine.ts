import type { SupportedLanguage } from '@/types/audio';

export interface TtsUtteranceRequest {
  id: string;
  text: string;
  language: SupportedLanguage;
  rate?: number;
}

export interface TtsProvider {
  readonly name: string;
  isSupported(): boolean;
  unlock(): void;
  speak(request: TtsUtteranceRequest): void;
  stop(): void;
  dispose(): void;
}

interface QueuedSpeech {
  id: string;
  text: string;
  language: SupportedLanguage;
  rate: number;
}

const MAX_TTS_QUEUE = 3;

/**
 * Low-latency Web Speech Synthesis TTS engine with dedicated Hindi (hi-IN)
 * and English (en-IN/en-US) voice selection, sequential queuing, and stale-item dropping.
 */
export class BrowserSpeechSynthesisTts implements TtsProvider {
  readonly name = 'web-speech-synthesis';
  private queue: QueuedSpeech[] = [];
  private speaking = false;
  private disposed = false;
  private voices: SpeechSynthesisVoice[] = [];
  private onSpeakingChange?: (isSpeaking: boolean) => void;
  private handleVoicesChanged = () => {
    this.refreshVoices();
  };

  constructor(onSpeakingChange?: (isSpeaking: boolean) => void) {
    this.onSpeakingChange = onSpeakingChange;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      this.refreshVoices();
      window.speechSynthesis.addEventListener(
        'voiceschanged',
        this.handleVoicesChanged,
      );
    }
  }

  isSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  /**
   * Call from a user interaction (e.g., button click) to unlock browser audio playback.
   */
  unlock(): void {
    if (!this.isSupported()) return;
    try {
      this.refreshVoices();
      const primer = new SpeechSynthesisUtterance('');
      primer.volume = 0;
      window.speechSynthesis.speak(primer);
    } catch {
      // Ignore unlock failures
    }
  }

  speak(request: TtsUtteranceRequest): void {
    if (this.disposed || !this.isSupported()) return;
    const cleaned = request.text.trim();
    if (!cleaned) return;

    // Bound queue so AI voice never falls far behind live speech
    if (this.queue.length >= MAX_TTS_QUEUE) {
      this.queue.shift();
    }

    this.queue.push({
      id: request.id,
      text: cleaned,
      language: request.language,
      rate: request.rate ?? 1.05,
    });

    if (!this.speaking) {
      this.pump();
    }
  }

  stop(): void {
    this.queue = [];
    this.speaking = false;
    this.onSpeakingChange?.(false);
    if (this.isSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancel errors
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.removeEventListener(
        'voiceschanged',
        this.handleVoicesChanged,
      );
    }
  }

  getAvailableVoicesSummary(): { hindi: string | null; english: string | null } {
    this.refreshVoices();
    return {
      hindi: this.selectVoice('hi')?.name ?? null,
      english: this.selectVoice('en')?.name ?? null,
    };
  }

  private refreshVoices(): void {
    if (!this.isSupported()) return;
    try {
      this.voices = window.speechSynthesis.getVoices();
    } catch {
      this.voices = [];
    }
  }

  private selectVoice(language: SupportedLanguage): SpeechSynthesisVoice | null {
    if (this.voices.length === 0) {
      this.refreshVoices();
    }
    if (this.voices.length === 0) return null;

    const targetPrefixes =
      language === 'hi' ? ['hi-in', 'hi'] : ['en-in', 'en-us', 'en-gb', 'en'];

    for (const prefix of targetPrefixes) {
      // Prefer Google or Apple natural voices when present
      const preferred = this.voices.find(
        (v) =>
          v.lang.toLowerCase().startsWith(prefix) &&
          (v.name.includes('Google') ||
            v.name.includes('Lekha') ||
            v.name.includes('Samantha') ||
            v.name.includes('Natural')),
      );
      if (preferred) return preferred;

      const anyMatch = this.voices.find((v) =>
        v.lang.toLowerCase().startsWith(prefix),
      );
      if (anyMatch) return anyMatch;
    }

    return null;
  }

  private pump(): void {
    if (this.disposed || !this.isSupported()) return;
    const next = this.queue.shift();
    if (!next) {
      this.speaking = false;
      this.onSpeakingChange?.(false);
      return;
    }

    this.speaking = true;
    this.onSpeakingChange?.(true);

    const utterance = new SpeechSynthesisUtterance(next.text);
    utterance.lang = next.language === 'hi' ? 'hi-IN' : 'en-US';
    utterance.rate = Math.max(0.75, Math.min(1.5, next.rate));
    utterance.pitch = 1;
    utterance.volume = 1;

    const voice = this.selectVoice(next.language);
    if (voice) {
      utterance.voice = voice;
    }

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(watchdog);
      this.pump();
    };

    // Safety watchdog in case a browser speech engine drops onend
    const watchdog = setTimeout(finish, Math.max(4000, next.text.length * 140));

    utterance.onend = finish;
    utterance.onerror = finish;

    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      finish();
    }
  }
}
