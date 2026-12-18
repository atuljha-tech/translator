'use client';

import { AlertCircle, CheckCircle2, Loader2, RotateCcw } from 'lucide-react';
import { memo } from 'react';
import type { SubtitleAppearance, SubtitleFontSize } from '@/types/settings';
import type { SubtitleEntry } from '@/types/translation';

interface SubtitleItemProps {
  entry: SubtitleEntry;
  showOriginal: boolean;
  fontSize: SubtitleFontSize;
  appearance: SubtitleAppearance;
  onRetry: (entry: SubtitleEntry) => void;
}

const FONT_SIZE_CLASSES: Record<
  SubtitleFontSize,
  { translated: string; original: string }
> = {
  sm: { translated: 'text-sm leading-relaxed', original: 'text-xs' },
  md: { translated: 'text-base leading-relaxed', original: 'text-xs' },
  lg: { translated: 'text-lg leading-relaxed', original: 'text-sm' },
  xl: { translated: 'text-xl leading-relaxed', original: 'text-base' },
};

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const SubtitleItem = memo(function SubtitleItem({
  entry,
  showOriginal,
  fontSize,
  appearance,
  onRetry,
}: SubtitleItemProps) {
  const sizes = FONT_SIZE_CLASSES[fontSize];
  const isPending =
    entry.status === 'transcribing' ||
    entry.status === 'translating' ||
    entry.status === 'streaming';

  const containerStyle =
    appearance === 'captions'
      ? 'rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs'
      : appearance === 'compact'
        ? 'rounded-xl border-l-2 border-[#1a73e8] bg-slate-50 px-3 py-2'
        : `rounded-2xl border p-3.5 ${
            entry.isLocal
              ? 'border-blue-100 bg-blue-50/40'
              : 'border-slate-200 bg-white shadow-xs'
          }`;

  const primaryText = entry.translatedText || entry.originalText;
  const shouldShowOriginal =
    showOriginal &&
    !entry.isLocal &&
    Boolean(entry.originalText) &&
    entry.originalText !== entry.translatedText;

  return (
    <article
      className={`${containerStyle} transition-opacity`}
      data-testid={`subtitle-item-${entry.id}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span
            className={`font-semibold ${
              entry.isLocal ? 'text-[#1a73e8]' : 'text-emerald-700'
            }`}
          >
            {entry.speakerName}
          </span>
          {entry.isProvisional && entry.status !== 'error' && (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700 border border-amber-200">
              Live
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-500">
          {isPending && (
            <span className="inline-flex items-center gap-1 text-[#1a73e8]">
              <Loader2 className="h-3 w-3 animate-spin" />
            </span>
          )}
          {entry.status === 'final' && !entry.isProvisional && (
            <CheckCircle2 className="h-3 w-3 text-emerald-600" />
          )}
          {entry.status === 'error' && (
            <span className="inline-flex items-center gap-1 text-rose-600">
              <AlertCircle className="h-3 w-3" />
              Failed
            </span>
          )}
          <span className="font-mono text-slate-400">{formatTime(entry.createdAt)}</span>
        </div>
      </div>

      {shouldShowOriginal && (
        <p className={`mt-1.5 text-slate-500 ${sizes.original}`}>
          {entry.originalText}
        </p>
      )}

      <div className="mt-1">
        {entry.status === 'error' ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            <span>{entry.errorMessage || 'Could not process this sentence.'}</span>
            <button
              type="button"
              onClick={() => onRetry(entry)}
              className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 font-medium text-rose-700 border border-rose-200 hover:bg-rose-100 transition"
            >
              <RotateCcw className="h-3 w-3" />
              Retry
            </button>
          </div>
        ) : primaryText ? (
          <p
            className={`font-medium ${
              entry.isProvisional ? 'text-slate-700' : 'text-slate-900'
            } ${sizes.translated}`}
          >
            {primaryText}
          </p>
        ) : (
          <p className="text-sm italic text-slate-400">Listening…</p>
        )}
      </div>
    </article>
  );
});
