type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const REDACT_KEYS = new Set([
  'authorization',
  'apiKey',
  'api_key',
  'groqApiKey',
  'GROQ_API_KEY',
  'token',
  'secret',
  'audio',
  'transcript',
  'originalText',
  'translatedText',
]);

function sanitizeMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (REDACT_KEYS.has(key)) {
      sanitized[key] = '[REDACTED]';
      continue;
    }
    if (typeof value === 'string' && value.startsWith('gsk_')) {
      sanitized[key] = '[REDACTED_KEY]';
      continue;
    }
    sanitized[key] = value;
  }
  return sanitized;
}

function log(level: LogLevel, scope: string, message: string, meta?: Record<string, unknown>): void {
  const safeMeta = sanitizeMeta(meta);
  const payload = safeMeta ? ` ${JSON.stringify(safeMeta)}` : '';
  const line = `[Translator:${scope}] ${message}${payload}`;

  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else if (level === 'debug') {
    if (process.env.NODE_ENV === 'development') {
      console.debug(line);
    }
  } else {
    console.info(line);
  }
}

export const logger = {
  debug: (scope: string, message: string, meta?: Record<string, unknown>) =>
    log('debug', scope, message, meta),
  info: (scope: string, message: string, meta?: Record<string, unknown>) =>
    log('info', scope, message, meta),
  warn: (scope: string, message: string, meta?: Record<string, unknown>) =>
    log('warn', scope, message, meta),
  error: (scope: string, message: string, meta?: Record<string, unknown>) =>
    log('error', scope, message, meta),
};
