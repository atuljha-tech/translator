interface CacheEntry {
  translatedText: string;
  model: string;
  createdAt: number;
}

/**
 * Bounded LRU + TTL cache for repeated short phrases (e.g., "Hello", "Okay", "ठीक है").
 */
export class TranslationCache {
  private readonly map = new Map<string, CacheEntry>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries = 200, ttlMs = 5 * 60 * 1000) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  static buildKey(sourceLang: string, targetLang: string, text: string): string {
    const normalized = text.trim().toLowerCase().replace(/\s+/g, ' ');
    return `${sourceLang}:${targetLang}:${normalized}`;
  }

  get(sourceLang: string, targetLang: string, text: string): CacheEntry | null {
    // Only cache context-independent short utterances (<= 80 chars) safely
    if (text.trim().length > 80) return null;

    const key = TranslationCache.buildKey(sourceLang, targetLang, text);
    const entry = this.map.get(key);
    if (!entry) return null;

    if (Date.now() - entry.createdAt > this.ttlMs) {
      this.map.delete(key);
      return null;
    }

    // Refresh LRU order
    this.map.delete(key);
    this.map.set(key, entry);
    return entry;
  }

  set(
    sourceLang: string,
    targetLang: string,
    text: string,
    translatedText: string,
    model: string,
  ): void {
    const trimmed = text.trim();
    if (!trimmed || trimmed.length > 80 || !translatedText.trim()) return;

    const key = TranslationCache.buildKey(sourceLang, targetLang, trimmed);
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }

    this.map.set(key, {
      translatedText: translatedText.trim(),
      model,
      createdAt: Date.now(),
    });
  }

  clear(): void {
    this.map.clear();
  }
}

export const serverTranslationCache = new TranslationCache();
