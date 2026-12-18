'use client';

import {
  Activity,
  Captions,
  Check,
  Copy,
  Mic,
  MicOff,
  PhoneOff,
  Settings2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useState } from 'react';

interface MeetingControlsProps {
  roomId: string;
  isMuted: boolean;
  isRemoteMuted: boolean;
  showOriginal: boolean;
  showDiagnostics: boolean;
  showSettings: boolean;
  onToggleMute: () => void;
  onToggleRemoteMute: () => void;
  onToggleShowOriginal: () => void;
  onToggleDiagnostics: () => void;
  onToggleSettings: () => void;
  onLeave: () => void;
}

export function MeetingControls({
  roomId,
  isMuted,
  isRemoteMuted,
  showOriginal,
  showDiagnostics,
  showSettings,
  onToggleMute,
  onToggleRemoteMute,
  onToggleShowOriginal,
  onToggleDiagnostics,
  onToggleSettings,
  onLeave,
}: MeetingControlsProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyInvite = async () => {
    try {
      const url = `${window.location.origin}/meeting/${encodeURIComponent(roomId)}`;
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-full border border-slate-200 bg-white px-4 py-2.5 shadow-sm">
      <div className="hidden sm:flex items-center gap-2 pl-2 text-xs text-slate-600">
        <span className="font-mono font-medium text-slate-800">{roomId}</span>
        <button
          type="button"
          onClick={handleCopyInvite}
          data-testid="copy-room-link-btn"
          className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200 transition"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-600" />
              <span className="text-emerald-700">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy link</span>
            </>
          )}
        </button>
      </div>

      {/* Center Google Meet style circular/pill controls */}
      <div className="flex flex-wrap items-center justify-center gap-2 mx-auto sm:mx-0">
        <button
          type="button"
          onClick={onToggleMute}
          data-testid="toggle-mic-btn"
          className={`inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-xs font-semibold transition ${
            isMuted
              ? 'bg-[#ea4335] text-white hover:bg-[#d93025]'
              : 'bg-[#f1f3f4] text-slate-800 hover:bg-slate-200'
          }`}
        >
          {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          <span>{isMuted ? 'Unmute Mic' : 'Mute Mic'}</span>
        </button>

        <button
          type="button"
          onClick={onToggleRemoteMute}
          data-testid="toggle-speaker-btn"
          className={`inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition ${
            isRemoteMuted
              ? 'bg-amber-100 text-amber-800'
              : 'bg-[#f1f3f4] text-slate-700 hover:bg-slate-200'
          }`}
          title="Mute or unmute remote speaker audio"
        >
          {isRemoteMuted ? (
            <VolumeX className="h-4 w-4" />
          ) : (
            <Volume2 className="h-4 w-4" />
          )}
          <span className="hidden md:inline">
            {isRemoteMuted ? 'Speaker Off' : 'Speaker On'}
          </span>
        </button>

        <button
          type="button"
          onClick={onToggleShowOriginal}
          data-testid="toggle-original-btn"
          className={`inline-flex h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition ${
            showOriginal
              ? 'bg-blue-50 text-[#1a73e8] ring-1 ring-[#1a73e8]/30'
              : 'bg-[#f1f3f4] text-slate-700 hover:bg-slate-200'
          }`}
          title="Show or hide original transcript"
        >
          <Captions className="h-4 w-4" />
          <span className="hidden md:inline">
            {showOriginal ? 'Original On' : 'Original Off'}
          </span>
        </button>

        <button
          type="button"
          onClick={onLeave}
          data-testid="leave-meeting-btn"
          className="inline-flex h-10 items-center gap-2 rounded-full bg-[#ea4335] px-5 text-xs font-semibold text-white hover:bg-[#d93025] transition"
        >
          <PhoneOff className="h-4 w-4" />
          <span>Leave</span>
        </button>
      </div>

      {/* Right panel toggles */}
      <div className="flex items-center gap-1.5 pr-1">
        <button
          type="button"
          onClick={onToggleDiagnostics}
          data-testid="toggle-diagnostics-btn"
          className={`inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition ${
            showDiagnostics
              ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-300'
              : 'bg-[#f1f3f4] text-slate-700 hover:bg-slate-200'
          }`}
          title="Toggle latency diagnostics"
        >
          <Activity className="h-4 w-4" />
          <span className="hidden lg:inline">Diagnostics</span>
        </button>

        <button
          type="button"
          onClick={onToggleSettings}
          data-testid="toggle-settings-btn"
          className={`inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition ${
            showSettings
              ? 'bg-blue-50 text-[#1a73e8] ring-1 ring-[#1a73e8]/30'
              : 'bg-[#f1f3f4] text-slate-700 hover:bg-slate-200'
          }`}
          title="Toggle settings"
        >
          <Settings2 className="h-4 w-4" />
          <span className="hidden lg:inline">Settings</span>
        </button>
      </div>
    </div>
  );
}
