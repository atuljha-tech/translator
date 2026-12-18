'use client';

import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Mic,
  RefreshCw,
  ShieldCheck,
  Video,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { LanguageSelector } from '@/components/settings/LanguageSelector';
import {
  loadParticipantName,
  saveParticipantName,
  saveUserSettings,
  useUserSettings,
} from '@/lib/settings/settings-storage';
import { sanitizeIdentifier } from '@/lib/utils/validation';

function generateRoomId(): string {
  const randomPart = Math.random().toString(36).slice(2, 6);
  const timePart = Date.now().toString(36).slice(-4);
  return `room-${timePart}-${randomPart}`;
}

function MeetingSetupContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const initialRoomParam = searchParams.get('roomId') ?? '';
  const initialMode =
    searchParams.get('mode') === 'create'
      ? 'create'
      : initialRoomParam
        ? 'join'
        : 'create';

  const [mode, setMode] = useState<'create' | 'join'>(initialMode);
  const [roomId, setRoomId] = useState(() =>
    initialRoomParam ? sanitizeIdentifier(initialRoomParam, '') : generateRoomId(),
  );
  const [participantName, setParticipantName] = useState(() => loadParticipantName());
  const [settings, setSettings] = useUserSettings();
  const [micStatus, setMicStatus] = useState<'idle' | 'testing' | 'granted' | 'denied'>(
    'idle',
  );
  const [micLevel, setMicLevel] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);

  const testStreamRef = useRef<MediaStream | null>(null);
  const testCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

  const stopMicTest = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (testStreamRef.current) {
      testStreamRef.current.getTracks().forEach((t) => t.stop());
      testStreamRef.current = null;
    }
    if (testCtxRef.current) {
      void testCtxRef.current.close().catch(() => {});
      testCtxRef.current = null;
    }
    setMicLevel(0);
  };

  useEffect(() => {
    return () => {
      stopMicTest();
    };
  }, []);

  const handleTestMicrophone = async () => {
    stopMicTest();
    setMicStatus('testing');
    setFormError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      testStreamRef.current = stream;
      setMicStatus('granted');

      const AudioCtx = window.AudioContext;
      const ctx = new AudioCtx();
      testCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!testStreamRef.current) return;
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        setMicLevel(Math.min(100, Math.round(rms * 350)));
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      setMicStatus('denied');
      setFormError(
        'Microphone permission was denied or no microphone was found. You can still join in listen-only mode.',
      );
    }
  };

  const handleJoinMeeting = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const safeRoom = sanitizeIdentifier(roomId, '');
    if (!safeRoom) {
      setFormError(
        'Please enter a valid Room ID (letters, numbers, hyphens, underscores).',
      );
      return;
    }

    const safeName = participantName.trim() || 'Participant';
    if (!settings.processingConsentAccepted) {
      setFormError('Please confirm audio processing consent before joining the meeting.');
      return;
    }

    stopMicTest();
    saveParticipantName(safeName);
    saveUserSettings(settings);

    const params = new URLSearchParams({
      name: safeName,
      lang: settings.preferredLanguage,
    });
    router.push(`/meeting/${encodeURIComponent(safeRoom)}?${params.toString()}`);
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#f8f9fa] text-slate-900">
      <header className="border-b border-slate-200 bg-white px-4 py-3.5 sm:px-6">
        <div className="mx-auto flex max-w-3xl items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900 transition"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Translator</span>
          </Link>
          <Link
            href="/settings"
            className="text-xs font-medium text-[#1a73e8] hover:underline"
          >
            Settings
          </Link>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-10 sm:px-6">
        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1a73e8] text-white">
              <Video className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-xl font-semibold text-slate-900">
                Ready to join?
              </h1>
              <p className="text-xs text-slate-500">
                Select your own language. Incoming speech is translated into your
                language in real time.
              </p>
            </div>
          </div>

          {/* Mode Tabs */}
          <div className="mt-6 grid grid-cols-2 gap-1.5 rounded-full border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('create');
                if (!roomId || initialRoomParam) setRoomId(generateRoomId());
              }}
              className={`rounded-full py-2 text-xs font-semibold transition ${
                mode === 'create'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Create New Room
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('join');
                if (!initialRoomParam) setRoomId('');
              }}
              className={`rounded-full py-2 text-xs font-semibold transition ${
                mode === 'join'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Join Existing Room
            </button>
          </div>

          <form onSubmit={handleJoinMeeting} className="mt-6 space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">
                  Meeting Room Code
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={roomId}
                    onChange={(e) => setRoomId(e.target.value)}
                    placeholder="e.g. room-84f2"
                    data-testid="room-id-input"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 focus:border-[#1a73e8] focus:outline-none"
                    required
                  />
                  {mode === 'create' && (
                    <button
                      type="button"
                      onClick={() => setRoomId(generateRoomId())}
                      title="Generate new room code"
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                    >
                      <RefreshCw className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700">
                  Your Name
                </label>
                <input
                  type="text"
                  value={participantName}
                  onChange={(e) => setParticipantName(e.target.value)}
                  placeholder="e.g. Alice or Atul"
                  data-testid="participant-name-input"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1a73e8] focus:outline-none"
                  required
                />
              </div>
            </div>

            <LanguageSelector
              preferredLanguage={settings.preferredLanguage}
              targetLanguage={settings.targetLanguage}
              autoDetectLanguage={settings.autoDetectLanguage}
              onChange={(lang) => {
                const next = { ...settings, ...lang };
                setSettings(next);
                saveUserSettings(next);
              }}
            />

            {/* Microphone Check */}
            <div className="rounded-2xl border border-slate-200 bg-[#f8f9fa] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Mic
                    className={`h-4 w-4 ${
                      micStatus === 'granted'
                        ? 'text-emerald-600'
                        : micStatus === 'denied'
                          ? 'text-rose-600'
                          : 'text-slate-500'
                    }`}
                  />
                  <div>
                    <p className="text-xs font-semibold text-slate-800">
                      Microphone Check
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {micStatus === 'granted'
                        ? 'Microphone granted and receiving audio.'
                        : micStatus === 'denied'
                          ? 'Microphone access denied.'
                          : 'Check your microphone before entering the room.'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleTestMicrophone()}
                  data-testid="test-mic-btn"
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
                >
                  {micStatus === 'granted' ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      Mic Ready
                    </>
                  ) : (
                    <>
                      <Mic className="h-3.5 w-3.5 text-[#1a73e8]" />
                      Check Microphone
                    </>
                  )}
                </button>
              </div>

              {micStatus === 'granted' && (
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-all duration-75"
                    style={{ width: `${micLevel}%` }}
                  />
                </div>
              )}
            </div>

            {/* Consent Notice */}
            <label className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-[#f8f9fa] p-4 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.processingConsentAccepted}
                onChange={(e) => {
                  const next = {
                    ...settings,
                    processingConsentAccepted: e.target.checked,
                  };
                  setSettings(next);
                  saveUserSettings(next);
                }}
                data-testid="consent-checkbox"
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#1a73e8]"
              />
              <div className="text-xs leading-relaxed text-slate-600">
                <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                  Audio Processing Notice
                </span>
                <p className="mt-0.5 text-slate-500">
                  Short audio chunks are processed transiently in memory via our server
                  and Groq AI for live speech recognition and translation. Audio and
                  transcripts are not stored after the meeting ends.
                </p>
              </div>
            </label>

            {formError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
                {formError}
              </div>
            )}

            <button
              type="submit"
              data-testid="enter-meeting-btn"
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[#1a73e8] px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-[#1557b0] transition"
            >
              <span>{mode === 'create' ? 'Join now' : 'Join meeting'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}

export default function MeetingSetupPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#f8f9fa] text-sm text-slate-500">
          Loading meeting setup…
        </div>
      }
    >
      <MeetingSetupContent />
    </Suspense>
  );
}
