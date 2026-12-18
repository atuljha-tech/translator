'use client';

import { AlertTriangle, Languages, ShieldAlert, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LatencyDashboard } from '@/components/diagnostics/LatencyDashboard';
import { TranslationSettings } from '@/components/settings/TranslationSettings';
import { useMeeting } from '@/hooks/useMeeting';
import { useUserSettings } from '@/lib/settings/settings-storage';
import type { SupportedLanguage } from '@/types/audio';
import type { MeetingSessionConfig } from '@/types/meeting';
import type { UserSettings } from '@/types/settings';
import { ConnectionIndicator } from './ConnectionIndicator';
import { MeetingControls } from './MeetingControls';
import { ParticipantCard } from './ParticipantCard';
import { SubtitlePanel } from './SubtitlePanel';

interface MeetingRoomProps {
  session: MeetingSessionConfig;
  languageOverride?: SupportedLanguage;
}

function RemoteAudioSink({
  stream,
  volume,
  muted,
}: {
  stream: MediaStream;
  volume: number;
  muted: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch(() => {});
    return () => {
      el.srcObject = null;
    };
  }, [stream]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.volume = muted ? 0 : volume;
  }, [volume, muted]);

  return <audio ref={audioRef} autoPlay playsInline muted={muted} />;
}

export function MeetingRoom({ session, languageOverride }: MeetingRoomProps) {
  const router = useRouter();
  const [storedSettings, setStoredSettings] = useUserSettings();
  const [activeLanguageOverride, setActiveLanguageOverride] = useState<
    SupportedLanguage | undefined
  >(languageOverride);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [groqConfigured, setGroqConfigured] = useState<boolean | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const settings: UserSettings = useMemo(() => {
    if (!activeLanguageOverride) return storedSettings;
    return {
      ...storedSettings,
      preferredLanguage: activeLanguageOverride,
      targetLanguage: activeLanguageOverride === 'en' ? 'hi' : 'en',
    };
  }, [storedSettings, activeLanguageOverride]);

  const handleSettingsChange = (next: UserSettings) => {
    if (next.preferredLanguage !== settings.preferredLanguage) {
      setActiveLanguageOverride(undefined);
    }
    setStoredSettings(next);
  };

  useEffect(() => {
    const timer = setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    fetch('/api/health')
      .then((res) => res.json())
      .then((data: { groqConfigured?: boolean }) => {
        if (active && typeof data.groqConfigured === 'boolean') {
          setGroqConfigured(data.groqConfigured);
        }
      })
      .catch(() => {
        if (active) setGroqConfigured(null);
      });
    return () => {
      active = false;
    };
  }, []);

  const meeting = useMeeting({
    session,
    settings,
    onSettingsChange: handleSettingsChange,
  });

  const remoteVolume =
    meeting.isRemoteMutedByUser
      ? 0
      : settings.audioOutputMode === 'dubbed' && settings.aiVoiceEnabled
        ? 0
        : settings.audioOutputMode === 'both' && settings.aiVoiceEnabled
          ? 0.25
          : 1;

  const handleLeave = async () => {
    await meeting.leaveMeeting();
    router.push('/meeting');
  };

  const formattedClock = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, '0')}:${String(
    elapsedSeconds % 60,
  ).padStart(2, '0')}`;

  return (
    <div
      className="flex min-h-screen flex-col bg-[#f8f9fa] text-slate-900"
      onClick={() => meeting.unlockAiVoice()}
    >
      {/* Independent WebRTC audio playback for every remote participant */}
      {Object.entries(meeting.remoteStreams).map(([peerId, stream]) => (
        <RemoteAudioSink
          key={peerId}
          stream={stream}
          volume={remoteVolume}
          muted={meeting.isRemoteMutedByUser}
        />
      ))}

      {/* Top Google Meet style header */}
      <header className="border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="flex items-center gap-2 text-slate-800 hover:text-[#1a73e8] transition"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#1a73e8] text-white">
                <Languages className="h-4 w-4" />
              </span>
              <span className="font-semibold tracking-tight">Translator</span>
            </Link>
            <span className="text-slate-300">|</span>
            <span className="font-mono text-xs font-medium text-slate-500">
              {formattedClock}
            </span>
            <span className="text-slate-300">|</span>
            <code
              className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-xs font-medium text-slate-700"
              data-testid="meeting-room-id"
            >
              {session.roomId}
            </code>
          </div>

          <ConnectionIndicator
            status={meeting.localParticipant.connectionState}
            remoteCount={meeting.remoteParticipants.length}
            onReconnect={() => void meeting.reconnectPeer()}
          />
        </div>
      </header>

      {/* Main Meeting Grid (Google Meet White Stage + Captions Side Panel) */}
      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 p-4 sm:p-6">
        {groqConfigured === false && (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800"
            data-testid="groq-missing-banner"
          >
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                <strong>GROQ_API_KEY is not configured.</strong> Add{' '}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono border border-amber-200">
                  GROQ_API_KEY
                </code>{' '}
                to{' '}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono border border-amber-200">
                  .env.local
                </code>
                .
              </span>
            </div>
          </div>
        )}

        {meeting.degradedModeMessage && (
          <div
            className="flex items-center gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800"
            data-testid="degraded-mode-banner"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>{meeting.degradedModeMessage}</span>
          </div>
        )}

        {meeting.errors.map((err) => (
          <div
            key={err.id}
            className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs text-rose-700"
          >
            <span>
              <strong className="uppercase">{err.scope}:</strong> {err.message}
            </span>
            <button
              type="button"
              onClick={() => meeting.dismissError(err.id)}
              className="rounded p-1 hover:bg-rose-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}

        {/* Stage (supports 2, 3, 4, 5, 6+ tiles) + Live Captions Panel */}
        <div
          className={`grid flex-1 gap-4 ${
            showSettings
              ? 'lg:grid-cols-[1.1fr_0.95fr_340px]'
              : 'lg:grid-cols-[1.15fr_0.85fr]'
          }`}
        >
          {/* Left: Dynamic Multi-Participant Tile Grid */}
          <div className="flex flex-col gap-4">
            <div
              className={`grid gap-3 ${
                meeting.remoteParticipants.length >= 3
                  ? 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3'
                  : 'grid-cols-1 sm:grid-cols-2'
              }`}
              data-testid="participant-grid"
            >
              <ParticipantCard
                participant={meeting.localParticipant}
                pipelineStatus={meeting.localPipelineStatus}
              />

              {meeting.remoteParticipants.length === 0 ? (
                <ParticipantCard
                  participant={null}
                  isWaitingPlaceholder
                />
              ) : (
                meeting.remoteParticipants.map((remote) => (
                  <ParticipantCard
                    key={remote.participantId}
                    participant={remote}
                  />
                ))
              )}
            </div>

            {showDiagnostics && (
              <LatencyDashboard
                summary={meeting.latencySummary}
                samples={meeting.latencySamples}
                droppedChunks={meeting.droppedChunks}
                queueStats={meeting.getQueueStats()}
                groqConfigured={groqConfigured}
                onReset={meeting.resetLatency}
              />
            )}
          </div>

          {/* Right: 2-Box Live Translated Captions Panel */}
          <div className="flex min-h-[380px] flex-col">
            <SubtitlePanel
              latestLocal={meeting.latestLocal}
              latestRemote={meeting.latestRemote}
              subtitles={meeting.subtitles}
              showOriginal={settings.showOriginalTranscript}
              fontSize={settings.subtitleFontSize}
              appearance={settings.subtitleAppearance}
              onRetry={meeting.retrySubtitleTranslation}
              onClear={meeting.clearSubtitles}
            />
          </div>

          {showSettings && (
            <aside className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm overflow-y-auto max-h-[650px]">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">
                  Meeting Settings
                </h2>
                <button
                  type="button"
                  onClick={() => setShowSettings(false)}
                  className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <TranslationSettings
                settings={settings}
                onChange={handleSettingsChange}
                compact
              />
            </aside>
          )}
        </div>

        {/* Bottom Floating Google Meet Control Bar */}
        <MeetingControls
          roomId={session.roomId}
          isMuted={meeting.isMuted}
          isRemoteMuted={meeting.isRemoteMutedByUser}
          showOriginal={settings.showOriginalTranscript}
          showDiagnostics={showDiagnostics}
          showSettings={showSettings}
          onToggleMute={meeting.toggleMute}
          onToggleRemoteMute={meeting.toggleRemoteAudioMute}
          onToggleShowOriginal={() =>
            handleSettingsChange({
              ...settings,
              showOriginalTranscript: !settings.showOriginalTranscript,
            })
          }
          onToggleDiagnostics={() => setShowDiagnostics((v) => !v)}
          onToggleSettings={() => setShowSettings((v) => !v)}
          onLeave={() => void handleLeave()}
        />
      </main>
    </div>
  );
}
