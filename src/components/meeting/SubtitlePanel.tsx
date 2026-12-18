'use client';

import { ArrowDown, Captions, History, Mic, Trash2, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SubtitleAppearance, SubtitleFontSize } from '@/types/settings';
import type { SubtitleEntry } from '@/types/translation';
import { SubtitleItem } from './SubtitleItem';

interface SubtitlePanelProps {
  latestLocal: SubtitleEntry | null;
  latestRemote: SubtitleEntry | null;
  subtitles: SubtitleEntry[];
  showOriginal: boolean;
  fontSize: SubtitleFontSize;
  appearance: SubtitleAppearance;
  onRetry: (entry: SubtitleEntry) => void;
  onClear: () => void;
}

export function SubtitlePanel({
  latestLocal,
  latestRemote,
  subtitles,
  showOriginal,
  fontSize,
  appearance,
  onRetry,
  onClear,
}: SubtitlePanelProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [viewMode, setViewMode] = useState<'movie' | 'history'>('movie');

  useEffect(() => {
    if (viewMode !== 'history' || !autoScroll || !scrollContainerRef.current) return;
    scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
  }, [subtitles, autoScroll, viewMode]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAutoScroll(distanceFromBottom < 48);
  };

  const jumpToLatest = () => {
    setAutoScroll(true);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
    }
  };

  return (
    <section className="relative flex flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-2">
          <Captions className="h-4 w-4 text-[#1a73e8]" />
          <h2 className="text-sm font-semibold text-slate-900">
            {viewMode === 'movie' ? 'Live Captions' : 'Caption History'}
          </h2>
          {viewMode === 'history' && (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600">
              {subtitles.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setViewMode((m) => (m === 'movie' ? 'history' : 'movie'))}
            data-testid="toggle-caption-mode-btn"
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition ${
              viewMode === 'history'
                ? 'bg-blue-50 text-[#1a73e8]'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>{viewMode === 'movie' ? 'History' : 'Latest Only'}</span>
          </button>

          {(latestLocal || latestRemote || subtitles.length > 0) && (
            <button
              type="button"
              onClick={onClear}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 transition"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </button>
          )}
        </div>
      </div>

      {viewMode === 'movie' ? (
        <div
          className="flex flex-1 flex-col justify-between gap-3 bg-[#f8f9fa] p-4"
          data-testid="subtitle-feed"
        >
          {/* Box 1: You */}
          <div className="flex flex-1 flex-col rounded-2xl border border-blue-200/80 bg-white p-4 shadow-xs">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-[#1a73e8]">
              <Mic className="h-3.5 w-3.5" />
              <span>You</span>
            </div>
            {latestLocal ? (
              <SubtitleItem
                entry={latestLocal}
                showOriginal={false}
                fontSize={fontSize}
                appearance="captions"
                onRetry={onRetry}
              />
            ) : (
              <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center text-xs text-slate-500">
                What you say appears here.
              </div>
            )}
          </div>

          {/* Box 2: Others */}
          <div className="flex flex-1 flex-col rounded-2xl border border-emerald-200/80 bg-white p-4 shadow-xs">
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
              <Users className="h-3.5 w-3.5" />
              <span>Others</span>
            </div>
            {latestRemote ? (
              <SubtitleItem
                entry={latestRemote}
                showOriginal={showOriginal}
                fontSize={fontSize}
                appearance="captions"
                onRetry={onRetry}
              />
            ) : (
              <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center text-xs text-slate-500">
                What others say appears here in your language.
              </div>
            )}
          </div>
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="flex-1 space-y-2.5 overflow-y-auto bg-[#f8f9fa] p-4"
          data-testid="subtitle-feed"
        >
          {subtitles.length === 0 ? (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center text-center">
              <p className="text-sm font-medium text-slate-700">No captions yet</p>
              <p className="mt-1 text-xs text-slate-500">
                Speak to see live captions.
              </p>
            </div>
          ) : (
            subtitles.map((entry) => (
              <SubtitleItem
                key={entry.id}
                entry={entry}
                showOriginal={showOriginal}
                fontSize={fontSize}
                appearance={appearance}
                onRetry={onRetry}
              />
            ))
          )}
        </div>
      )}

      {viewMode === 'history' && !autoScroll && subtitles.length > 0 && (
        <button
          type="button"
          onClick={jumpToLatest}
          className="absolute bottom-4 right-4 inline-flex items-center gap-1.5 rounded-full bg-[#1a73e8] px-3.5 py-1.5 text-xs font-medium text-white shadow-md hover:bg-[#1557b0] transition"
        >
          <ArrowDown className="h-3.5 w-3.5" />
          Jump to latest
        </button>
      )}
    </section>
  );
}
