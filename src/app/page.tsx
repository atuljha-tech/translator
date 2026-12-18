'use client';

import {
  ArrowRight,
  Captions,
  Cpu,
  Globe2,
  Languages,
  Settings,
  ShieldCheck,
  Video,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

export default function LandingPage() {
  const router = useRouter();
  const [joinRoomId, setJoinRoomId] = useState('');
  const [groqConfigured, setGroqConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d: { groqConfigured?: boolean }) => {
        if (typeof d.groqConfigured === 'boolean') {
          setGroqConfigured(d.groqConfigured);
        }
      })
      .catch(() => {});
  }, []);

  const handleQuickJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = joinRoomId.trim();
    if (!cleaned) {
      router.push('/meeting');
      return;
    }
    router.push(`/meeting?roomId=${encodeURIComponent(cleaned)}`);
  };

  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900">
      {/* Top Navbar (Google Meet White Style) */}
      <header className="border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1a73e8] text-white shadow-sm">
              <Languages className="h-5 w-5" />
            </span>
            <span className="text-lg font-semibold tracking-tight text-slate-800">
              Translator
            </span>
          </div>

          <nav className="flex items-center gap-2.5">
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
                groqConfigured === true
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : groqConfigured === false
                    ? 'border-amber-200 bg-amber-50 text-amber-700'
                    : 'border-slate-200 bg-slate-50 text-slate-500'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  groqConfigured === true
                    ? 'bg-emerald-500'
                    : groqConfigured === false
                      ? 'bg-amber-500'
                      : 'bg-slate-400'
                }`}
              />
              {groqConfigured === true
                ? 'Groq AI Ready'
                : groqConfigured === false
                  ? 'Configure GROQ_API_KEY'
                  : 'Checking API…'}
            </span>

            <Link
              href="/settings"
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
            >
              <Settings className="h-3.5 w-3.5" />
              Settings
            </Link>
            <Link
              href="/meeting"
              className="inline-flex items-center gap-1.5 rounded-full bg-[#1a73e8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1557b0] transition"
            >
              New meeting
            </Link>
          </nav>
        </div>
      </header>

      {/* Main */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center gap-14 px-4 py-12 sm:px-6">
        <section className="grid grid-cols-1 gap-10 lg:grid-cols-[1.1fr_0.9fr] lg:items-center">
          <div className="space-y-6">
            <h1 className="text-4xl font-semibold tracking-tight text-slate-900 sm:text-5xl leading-tight">
              Real-time Hindi ↔ English meetings for everyone.
            </h1>

            <p className="max-w-xl text-base leading-relaxed text-slate-600">
              Speak naturally in English or Hindi. Translator connects participants over
              peer-to-peer WebRTC audio and delivers live translated captions in each
              listener’s preferred language.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link
                href="/meeting?mode=create"
                data-testid="landing-create-meeting-btn"
                className="inline-flex items-center gap-2 rounded-full bg-[#1a73e8] px-6 py-3 text-sm font-semibold text-white shadow-sm hover:bg-[#1557b0] transition"
              >
                <Video className="h-4 w-4" />
                New meeting
              </Link>

              <form onSubmit={handleQuickJoin} className="flex items-center gap-2">
                <input
                  type="text"
                  value={joinRoomId}
                  onChange={(e) => setJoinRoomId(e.target.value)}
                  placeholder="Enter a room code"
                  aria-label="Meeting Room ID"
                  className="w-48 rounded-full border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1a73e8] focus:outline-none"
                />
                <button
                  type="submit"
                  data-testid="landing-join-meeting-btn"
                  className="inline-flex items-center gap-1.5 rounded-full px-4 py-3 text-sm font-semibold text-[#1a73e8] hover:bg-blue-50 transition"
                >
                  Join
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>
            </div>

            <div className="flex flex-wrap items-center gap-5 pt-2 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <Globe2 className="h-4 w-4 text-[#1a73e8]" />
                English ↔ Hindi / Hinglish
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Captions className="h-4 w-4 text-emerald-600" />
                Live translated subtitles
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-slate-600" />
                Server-side Groq API
              </span>
            </div>
          </div>

          <div className="rounded-3xl border border-slate-200 bg-[#f8f9fa] p-6 shadow-sm">
            <div className="grid grid-cols-1 gap-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-semibold text-slate-800">Alice · English</span>
                  <span className="rounded-full bg-blue-50 px-2.5 py-0.5 font-medium text-[#1a73e8]">
                    EN → HI
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  “Let’s review the system architecture before deploying.”
                </p>
                <p className="mt-1 text-sm font-medium text-slate-900">
                  “डिप्लॉय करने से पहले सिस्टम आर्किटेक्चर की समीक्षा कर लेते हैं।”
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span className="font-semibold text-slate-800">Atul · Hindi</span>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700">
                    HI → EN
                  </span>
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  “हाँ बिल्कुल, मैं अभी स्क्रीन शेयर करता हूँ।”
                </p>
                <p className="mt-1 text-sm font-medium text-slate-900">
                  “Yes sure, I’ll share my screen right now.”
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-3 border-t border-slate-200 pt-10">
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <Zap className="h-5 w-5 text-[#1a73e8]" />
            <h2 className="mt-3 text-sm font-semibold text-slate-900">
              WebRTC Peer Audio
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Direct peer-to-peer WebRTC audio with independent capture per participant.
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <Cpu className="h-5 w-5 text-emerald-600" />
            <h2 className="mt-3 text-sm font-semibold text-slate-900">
              Sentence-Aware Pipeline
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              VAD silence filtering, fragment merging, and overlap deduplication.
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <ShieldCheck className="h-5 w-5 text-slate-700" />
            <h2 className="mt-3 text-sm font-semibold text-slate-900">
              Private &amp; Secure
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Audio is never persisted, and Groq API keys stay strictly on the server.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
