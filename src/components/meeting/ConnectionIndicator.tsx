'use client';

import { RefreshCw, Users, Wifi, WifiOff } from 'lucide-react';
import type { PeerConnectionStatus } from '@/types/meeting';

interface ConnectionIndicatorProps {
  status: PeerConnectionStatus;
  remoteCount: number;
  onReconnect?: () => void;
}

const STATUS_STYLES: Record<
  PeerConnectionStatus,
  { label: string; dotClass: string; badgeClass: string }
> = {
  waiting: {
    label: 'Waiting for others',
    dotClass: 'bg-amber-500 animate-pulse',
    badgeClass: 'border-amber-200 bg-amber-50 text-amber-800',
  },
  connecting: {
    label: 'Connecting…',
    dotClass: 'bg-blue-500 animate-pulse',
    badgeClass: 'border-blue-200 bg-blue-50 text-blue-700',
  },
  connected: {
    label: 'WebRTC Connected',
    dotClass: 'bg-emerald-500',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  },
  reconnecting: {
    label: 'Reconnecting…',
    dotClass: 'bg-amber-500 animate-ping',
    badgeClass: 'border-amber-200 bg-amber-50 text-amber-800',
  },
  disconnected: {
    label: 'Disconnected',
    dotClass: 'bg-slate-400',
    badgeClass: 'border-slate-200 bg-slate-100 text-slate-600',
  },
  failed: {
    label: 'Connection failed',
    dotClass: 'bg-rose-500',
    badgeClass: 'border-rose-200 bg-rose-50 text-rose-700',
  },
};

export function ConnectionIndicator({
  status,
  remoteCount,
  onReconnect,
}: ConnectionIndicatorProps) {
  const effectiveStatus: PeerConnectionStatus = remoteCount > 0 ? status : 'waiting';
  const style = STATUS_STYLES[effectiveStatus];

  return (
    <div className="flex items-center gap-2">
      <div
        className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700"
        data-testid="participant-count-badge"
      >
        <Users className="h-3.5 w-3.5 text-[#1a73e8]" />
        <span>{remoteCount + 1}</span>
      </div>

      <div
        className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${style.badgeClass}`}
        data-testid="webrtc-status-badge"
      >
        <span className={`h-2 w-2 rounded-full ${style.dotClass}`} />
        {effectiveStatus === 'failed' || effectiveStatus === 'disconnected' ? (
          <WifiOff className="h-3.5 w-3.5" />
        ) : (
          <Wifi className="h-3.5 w-3.5" />
        )}
        <span>{style.label}</span>
      </div>

      {(effectiveStatus === 'failed' || effectiveStatus === 'reconnecting') &&
        onReconnect && (
          <button
            type="button"
            onClick={onReconnect}
            className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
            title="Retry WebRTC connection"
          >
            <RefreshCw className="h-3 w-3" />
            Reconnect
          </button>
        )}
    </div>
  );
}
