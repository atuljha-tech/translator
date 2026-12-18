'use client';

import { Activity, Cpu, Gauge, RotateCcw } from 'lucide-react';
import type { LatencySample, LatencySummary } from '@/lib/utils/latency';

interface LatencyDashboardProps {
  summary: LatencySummary;
  samples: LatencySample[];
  droppedChunks: number;
  queueStats: {
    stt: { pending: number; active: number };
    translation: { pending: number; active: number };
  };
  groqConfigured: boolean | null;
  onReset: () => void;
}

function formatMs(val: number | null): string {
  if (val === null) return '—';
  if (val >= 1000) return `${(val / 1000).toFixed(2)}s`;
  return `${Math.round(val)}ms`;
}

export function LatencyDashboard({
  summary,
  samples,
  droppedChunks,
  queueStats,
  groqConfigured,
  onReset,
}: LatencyDashboardProps) {
  return (
    <div
      className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
      data-testid="latency-dashboard"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Gauge className="h-4 w-4 text-[#1a73e8]" />
          <h3 className="text-sm font-semibold text-slate-900">
            Latency Diagnostics
          </h3>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
              groqConfigured === true
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                : groqConfigured === false
                  ? 'bg-rose-50 text-rose-700 border border-rose-200'
                  : 'bg-slate-100 text-slate-500'
            }`}
          >
            {groqConfigured === true
              ? 'Groq API Ready'
              : groqConfigured === false
                ? 'GROQ_API_KEY Missing'
                : 'Checking Groq…'}
          </span>
          {samples.length > 0 && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        <MetricBox label="Avg STT" value={formatMs(summary.avgSttMs)} />
        <MetricBox label="Avg Translate" value={formatMs(summary.avgTranslationMs)} />
        <MetricBox label="Avg E2E" value={formatMs(summary.avgEndToEndMs)} highlight />
        <MetricBox label="P50 E2E" value={formatMs(summary.p50EndToEndMs)} />
        <MetricBox label="P95 E2E" value={formatMs(summary.p95EndToEndMs)} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-[#f8f9fa] px-3 py-2 text-xs text-slate-600">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <Cpu className="h-3.5 w-3.5 text-[#1a73e8]" />
            STT Queue:{' '}
            <strong className="font-mono text-slate-900">{queueStats.stt.active}</strong>{' '}
            active /{' '}
            <strong className="font-mono text-slate-900">{queueStats.stt.pending}</strong>{' '}
            pending
          </span>
          <span>
            Trans Queue:{' '}
            <strong className="font-mono text-slate-900">
              {queueStats.translation.active}
            </strong>{' '}
            active /{' '}
            <strong className="font-mono text-slate-900">
              {queueStats.translation.pending}
            </strong>{' '}
            pending
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span>
            Samples: <strong className="font-mono text-slate-900">{summary.count}</strong>
          </span>
          <span>
            Dropped:{' '}
            <strong className="font-mono text-amber-700">{droppedChunks}</strong>
          </span>
        </div>
      </div>

      {samples.length > 0 ? (
        <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left font-mono text-[11px]">
            <thead className="sticky top-0 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-1.5 font-medium">Speaker</th>
                <th className="px-3 py-1.5 font-medium">STT</th>
                <th className="px-3 py-1.5 font-medium">Translate</th>
                <th className="px-3 py-1.5 font-medium">Processing</th>
                <th className="px-3 py-1.5 font-medium">Total E2E</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {[...samples]
                .reverse()
                .slice(0, 12)
                .map((sample) => (
                  <tr key={sample.id}>
                    <td className="px-3 py-1.5 font-sans font-medium text-slate-900">
                      {sample.speakerName}
                    </td>
                    <td className="px-3 py-1.5">{formatMs(sample.sttLatencyMs)}</td>
                    <td className="px-3 py-1.5">
                      {formatMs(sample.translationLatencyMs)}
                    </td>
                    <td className="px-3 py-1.5">{formatMs(sample.processingOnlyMs)}</td>
                    <td className="px-3 py-1.5 font-semibold text-emerald-700">
                      {formatMs(sample.endToEndLatencyMs)}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-[#f8f9fa] px-3 py-2 text-xs text-slate-500">
          <Activity className="h-3.5 w-3.5" />
          <span>Latency breakdown populates as speech chunks complete.</span>
        </div>
      )}
    </div>
  );
}

function MetricBox({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-[#f8f9fa] px-3 py-2">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div
        className={`mt-0.5 font-mono text-base font-semibold ${
          highlight ? 'text-[#1a73e8]' : 'text-slate-900'
        }`}
      >
        {value}
      </div>
    </div>
  );
}
