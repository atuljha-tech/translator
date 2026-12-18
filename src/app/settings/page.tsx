'use client';

import { ArrowLeft, CheckCircle2, Settings } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { SubtitleItem } from '@/components/meeting/SubtitleItem';
import { TranslationSettings } from '@/components/settings/TranslationSettings';
import { useUserSettings } from '@/lib/settings/settings-storage';
import type { UserSettings } from '@/types/settings';
import type { SubtitleEntry } from '@/types/translation';

const PREVIEW_ENTRY: SubtitleEntry = {
  id: 'preview-1',
  meetingId: 'preview',
  speakerId: 'speaker-1',
  speakerName: 'Atul',
  isLocal: false,
  sequence: 1,
  originalText: 'एक बार हम इसे test करके देख सकते हैं।',
  translatedText: 'We can test it once and see.',
  sourceLanguage: 'hi',
  targetLanguage: 'en',
  status: 'final',
  isProvisional: false,
  createdAt: 1_765_560_000_000,
  updatedAt: 1_765_560_000_000,
  timestamps: {},
};

export default function SettingsPage() {
  const [settings, setSettings] = useUserSettings();
  const [savedNotice, setSavedNotice] = useState(false);

  const handleChange = (next: UserSettings) => {
    setSettings(next);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 1800);
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#f8f9fa] text-slate-900">
      <header className="border-b border-slate-200 bg-white px-4 py-3.5 sm:px-6">
        <div className="mx-auto flex max-w-4xl items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900 transition"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Translator</span>
          </Link>
          <div className="flex items-center gap-3">
            {savedNotice && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Saved
              </span>
            )}
            <Link
              href="/meeting"
              className="rounded-full bg-[#1a73e8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1557b0] transition"
            >
              Go to Meeting
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 space-y-6 px-4 py-8 sm:px-6">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-[#1a73e8] ring-1 ring-blue-200">
            <Settings className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              Translation &amp; Audio Settings
            </h1>
            <p className="text-xs text-slate-500">
              Preferences are saved locally and applied immediately in meetings.
            </p>
          </div>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <TranslationSettings settings={settings} onChange={handleChange} />
        </div>

        <div className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">
            Subtitle Style Preview
          </h2>
          <SubtitleItem
            entry={PREVIEW_ENTRY}
            showOriginal={settings.showOriginalTranscript}
            fontSize={settings.subtitleFontSize}
            appearance={settings.subtitleAppearance}
            onRetry={() => {}}
          />
        </div>
      </main>
    </div>
  );
}
