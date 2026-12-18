'use client';

import { Languages } from 'lucide-react';
import type { SupportedLanguage } from '@/types/audio';

interface LanguageSelectorProps {
  preferredLanguage: SupportedLanguage;
  targetLanguage: SupportedLanguage;
  autoDetectLanguage: boolean;
  onChange: (next: {
    preferredLanguage: SupportedLanguage;
    targetLanguage: SupportedLanguage;
    autoDetectLanguage: boolean;
  }) => void;
}

export function LanguageSelector({
  preferredLanguage,
  autoDetectLanguage,
  onChange,
}: LanguageSelectorProps) {
  const selectLanguage = (lang: SupportedLanguage) => {
    onChange({
      preferredLanguage: lang,
      targetLanguage: lang === 'en' ? 'hi' : 'en',
      autoDetectLanguage,
    });
  };

  return (
    <div className="space-y-3">
      <div>
        <label className="mb-2 block text-xs font-medium text-slate-700">
          Comfortable Language (I speak &amp; read in)
        </label>
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => selectLanguage('en')}
            data-testid="lang-option-en"
            className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${
              preferredLanguage === 'en'
                ? 'border-[#1a73e8] bg-blue-50 text-[#1a73e8] ring-1 ring-[#1a73e8]/30'
                : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Languages className="h-4 w-4" />
            <span>English (EN)</span>
          </button>

          <button
            type="button"
            onClick={() => selectLanguage('hi')}
            data-testid="lang-option-hi"
            className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${
              preferredLanguage === 'hi'
                ? 'border-emerald-600 bg-emerald-50 text-emerald-700 ring-1 ring-emerald-600/30'
                : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Languages className="h-4 w-4" />
            <span>Hindi (हिन्दी)</span>
          </button>
        </div>
        <p className="mt-1.5 text-[11px] text-slate-500">
          {preferredLanguage === 'en'
            ? 'Everyone else’s speech automatically translates into English for you.'
            : 'Everyone else’s speech automatically translates into Hindi for you.'}
        </p>
      </div>

      <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-[#f8f9fa] p-3 cursor-pointer">
        <input
          type="checkbox"
          checked={autoDetectLanguage}
          onChange={(e) =>
            onChange({
              preferredLanguage,
              targetLanguage: preferredLanguage === 'en' ? 'hi' : 'en',
              autoDetectLanguage: e.target.checked,
            })
          }
          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#1a73e8]"
        />
        <div>
          <span className="block text-sm font-medium text-slate-800">
            Auto-detect incoming language
          </span>
          <span className="block text-xs text-slate-500">
            Leave unchecked for higher Hindi/Hinglish accuracy when each speaker picks
            their language.
          </span>
        </div>
      </label>
    </div>
  );
}
