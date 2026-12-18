'use client';

import { Mic, MicOff, Radio, User } from 'lucide-react';
import { formatLanguageLabel } from '@/lib/utils/validation';
import type { AudioPipelineStatus } from '@/types/audio';
import type { ParticipantInfo } from '@/types/meeting';

interface ParticipantCardProps {
  participant: ParticipantInfo | null;
  pipelineStatus?: AudioPipelineStatus;
  isWaitingPlaceholder?: boolean;
}

const PIPELINE_LABELS: Record<AudioPipelineStatus, string> = {
  idle: 'Idle',
  initializing: 'Starting…',
  listening: 'Listening',
  speech: 'Speaking',
  muted: 'Muted',
  error: 'Audio error',
};

export function ParticipantCard({
  participant,
  pipelineStatus,
  isWaitingPlaceholder = false,
}: ParticipantCardProps) {
  if (!participant && isWaitingPlaceholder) {
    return (
      <div
        className="flex min-h-[190px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/80 p-5 text-center text-slate-500"
        data-testid="remote-participant-waiting"
      >
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-400">
          <User className="h-6 w-6" />
        </div>
        <p className="mt-3 text-sm font-medium text-slate-700">
          Waiting for others to join
        </p>
        <p className="mt-1 max-w-xs text-xs text-slate-500">
          Share the room link so others can join this meeting.
        </p>
        <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-[11px] font-medium text-amber-700 border border-amber-200">
          <Radio className="h-3 w-3 animate-pulse" />
          <span>Room active</span>
        </div>
      </div>
    );
  }

  if (!participant) return null;

  const isSpeaking = participant.isSpeaking && !participant.isMuted;
  const meterPercent = participant.isMuted
    ? 0
    : Math.min(100, Math.round(participant.audioLevel * 100));

  const statusText = participant.isLocal
    ? PIPELINE_LABELS[pipelineStatus ?? 'listening']
    : participant.isMuted
      ? 'Muted'
      : isSpeaking
        ? 'Speaking'
        : participant.connectionState === 'connected'
          ? 'Connected'
          : participant.connectionState === 'connecting'
            ? 'Connecting…'
            : 'In call';

  return (
    <div
      className={`relative flex min-h-[190px] flex-col justify-between overflow-hidden rounded-2xl border bg-white p-4 transition-all ${
        isSpeaking
          ? 'border-[#1a73e8] ring-2 ring-[#1a73e8]/20 shadow-md'
          : 'border-slate-200 shadow-sm'
      }`}
      data-testid={
        participant.isLocal ? 'local-participant-card' : 'remote-participant-card'
      }
    >
      <div className="flex items-center justify-between gap-2">
        {participant.isLocal ? (
          <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-medium text-[#1a73e8]">
            My Language: {formatLanguageLabel(participant.preferredLanguage ?? 'en')}
          </span>
        ) : (
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
            Participant
          </span>
        )}

        <div
          className={`flex h-8 w-8 items-center justify-center rounded-full ${
            participant.isMuted
              ? 'bg-rose-50 text-[#ea4335]'
              : isSpeaking
                ? 'bg-blue-50 text-[#1a73e8]'
                : 'bg-slate-100 text-slate-600'
          }`}
          title={participant.isMuted ? 'Microphone muted' : 'Microphone active'}
        >
          {participant.isMuted ? (
            <MicOff className="h-4 w-4" />
          ) : (
            <Mic className="h-4 w-4" />
          )}
        </div>
      </div>

      <div className="my-3 flex flex-col items-center justify-center">
        <div
          className={`relative flex h-16 w-16 items-center justify-center rounded-full text-lg font-semibold text-white transition-transform ${
            participant.isLocal ? 'bg-[#1a73e8]' : 'bg-emerald-600'
          } ${isSpeaking ? 'scale-105 ring-4 ring-blue-200' : ''}`}
        >
          {participant.name.slice(0, 2).toUpperCase()}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="truncate text-sm font-semibold text-slate-900">
              {participant.name}
            </span>
            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              {participant.isLocal ? 'You' : 'Peer'}
            </span>
          </div>
          <span className="text-[11px] font-medium text-slate-500">{statusText}</span>
        </div>

        <div className="h-1 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className={`h-full rounded-full transition-all duration-75 ${
              isSpeaking ? 'bg-[#1a73e8]' : 'bg-slate-300'
            }`}
            style={{ width: `${meterPercent}%` }}
          />
        </div>
      </div>
    </div>
  );
}
