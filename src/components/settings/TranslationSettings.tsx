'use client';

import { RefreshCw, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  type AudioOutputMode,
  DEFAULT_USER_SETTINGS,
  type SubtitleAppearance,
  type SubtitleFontSize,
  type UserSettings,
} from '@/types/settings';
import { LanguageSelector } from './LanguageSelector';

interface HealthModelsPayload {
  groqConfigured: boolean;
  stt: {
    defaultModel: string;
    supportedModels: string[];
  };
  translation: {
    defaultModel: string;
    recommendedModels: string[];
    accountModels: string[];
  };
}

interface TranslationSettingsProps {
  settings: UserSettings;
  onChange: (next: UserSettings) => void;
  compact?: boolean;
}

export function TranslationSettings({
  settings,
  onChange,
  compact = false,
}: TranslationSettingsProps) {
  const [healthModels, setHealthModels] = useState<HealthModelsPayload | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);

  const loadModels = async (includeAccountModels = false) => {
    setLoadingModels(true);
    try {
      const res = await fetch(
        includeAccountModels ? '/api/health?models=1' : '/api/health',
      );
      if (res.ok) {
        const data = (await res.json()) as HealthModelsPayload;
        setHealthModels(data);
      }
    } catch {
      // Ignore network errors
    } finally {
      setLoadingModels(false);
    }
  };

  useEffect(() => {
    let active = true;
    fetch('/api/health?models=1')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: HealthModelsPayload | null) => {
        if (active && data) {
          setHealthModels(data);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const translationModelChoices = Array.from(
    new Set([
      settings.translationModel,
      ...(healthModels?.translation.recommendedModels ?? [
        'openai/gpt-oss-20b',
        'openai/gpt-oss-120b',
        'qwen/qwen3.8-27b',
      ]),
      ...(healthModels?.translation.accountModels.filter(
        (id) => !id.toLowerCase().includes('whisper') && !id.toLowerCase().includes('guard'),
      ) ?? []),
    ]),
  );

  const sttModelChoices = Array.from(
    new Set([
      settings.sttModel,
      ...(healthModels?.stt.supportedModels ?? [
        'whisper-large-v3-turbo',
        'whisper-large-v3',
      ]),
    ]),
  );

  return (
    <div className="space-y-6 text-slate-900">
      <div>
        <h3 className="text-sm font-semibold text-slate-900">Language Configuration</h3>
        <p className="mt-0.5 text-xs text-slate-500">
          Choose your language. Incoming speech is translated into your language.
        </p>
        <div className="mt-3">
          <LanguageSelector
            preferredLanguage={settings.preferredLanguage}
            targetLanguage={settings.targetLanguage}
            autoDetectLanguage={settings.autoDetectLanguage}
            onChange={(lang) =>
              onChange({
                ...settings,
                ...lang,
              })
            }
          />
        </div>
      </div>

      <div className="border-t border-slate-200 pt-5 space-y-4">
        <h3 className="text-sm font-semibold text-slate-900">Subtitle Display</h3>

        <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-[#f8f9fa] p-3 cursor-pointer">
          <div>
            <span className="block text-sm font-medium text-slate-800">
              Show original transcript
            </span>
            <span className="block text-xs text-slate-500">
              Display recognized source speech alongside the translation.
            </span>
          </div>
          <input
            type="checkbox"
            checked={settings.showOriginalTranscript}
            onChange={(e) =>
              onChange({ ...settings, showOriginalTranscript: e.target.checked })
            }
            className="h-4 w-4 rounded border-slate-300 text-[#1a73e8]"
          />
        </label>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              Subtitle Font Size
            </label>
            <select
              value={settings.subtitleFontSize}
              onChange={(e) =>
                onChange({
                  ...settings,
                  subtitleFontSize: e.target.value as SubtitleFontSize,
                })
              }
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            >
              <option value="sm">Small</option>
              <option value="md">Medium (Default)</option>
              <option value="lg">Large</option>
              <option value="xl">Extra Large</option>
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              Subtitle Appearance
            </label>
            <select
              value={settings.subtitleAppearance}
              onChange={(e) =>
                onChange({
                  ...settings,
                  subtitleAppearance: e.target.value as SubtitleAppearance,
                })
              }
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
            >
              <option value="cards">Speaker Cards</option>
              <option value="captions">Clean Captions</option>
              <option value="compact">Compact Feed</option>
            </select>
          </div>
        </div>
      </div>

      <div className="border-t border-slate-200 pt-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Audio &amp; AI Pipeline
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Tune sentence pause timing, VAD sensitivity, and Groq models.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadModels(true)}
            disabled={loadingModels}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
          >
            <RefreshCw className={`h-3 w-3 ${loadingModels ? 'animate-spin' : ''}`} />
            Refresh Models
          </button>
        </div>

        <div className={`grid grid-cols-1 gap-4 ${compact ? '' : 'sm:grid-cols-2'}`}>
          <div>
            <label className="mb-1.5 flex items-center justify-between text-xs font-medium text-slate-700">
              <span>Max Chunk Window</span>
              <span className="font-mono text-[#1a73e8]">
                {(settings.chunkDurationMs / 1000).toFixed(1)}s
              </span>
            </label>
            <input
              type="range"
              min={2000}
              max={5000}
              step={250}
              value={settings.chunkDurationMs}
              onChange={(e) =>
                onChange({ ...settings, chunkDurationMs: Number(e.target.value) })
              }
              className="w-full accent-[#1a73e8]"
            />
          </div>

          <div>
            <label className="mb-1.5 flex items-center justify-between text-xs font-medium text-slate-700">
              <span>Chunk Overlap</span>
              <span className="font-mono text-[#1a73e8]">{settings.overlapMs}ms</span>
            </label>
            <input
              type="range"
              min={200}
              max={500}
              step={50}
              value={settings.overlapMs}
              onChange={(e) =>
                onChange({ ...settings, overlapMs: Number(e.target.value) })
              }
              className="w-full accent-[#1a73e8]"
            />
          </div>

          <div>
            <label className="mb-1.5 flex items-center justify-between text-xs font-medium text-slate-700">
              <span>VAD Threshold</span>
              <span className="font-mono text-[#1a73e8]">
                {settings.vadThreshold.toFixed(3)}
              </span>
            </label>
            <input
              type="range"
              min={0.01}
              max={0.06}
              step={0.005}
              value={settings.vadThreshold}
              onChange={(e) =>
                onChange({ ...settings, vadThreshold: Number(e.target.value) })
              }
              className="w-full accent-[#1a73e8]"
            />
          </div>

          <div>
            <label className="mb-1.5 flex items-center justify-between text-xs font-medium text-slate-700">
              <span>Context Window</span>
              <span className="font-mono text-[#1a73e8]">
                {settings.contextWindowSize} turns
              </span>
            </label>
            <input
              type="range"
              min={0}
              max={10}
              step={1}
              value={settings.contextWindowSize}
              onChange={(e) =>
                onChange({ ...settings, contextWindowSize: Number(e.target.value) })
              }
              className="w-full accent-[#1a73e8]"
            />
          </div>
        </div>

        <div className={`grid grid-cols-1 gap-4 ${compact ? '' : 'sm:grid-cols-2'}`}>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              Groq Speech-to-Text Model
            </label>
            <select
              value={settings.sttModel}
              onChange={(e) => onChange({ ...settings, sttModel: e.target.value })}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
            >
              {sttModelChoices.map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              Groq Translation Model
            </label>
            <select
              value={settings.translationModel}
              onChange={(e) =>
                onChange({ ...settings, translationModel: e.target.value })
              }
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900"
            >
              {translationModelChoices.map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className={`grid grid-cols-1 gap-4 ${compact ? '' : 'sm:grid-cols-2'}`}>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              Audio Output Mode (Optional AI Voice)
            </label>
            <select
              value={settings.audioOutputMode}
              onChange={(e) => {
                const mode = e.target.value as AudioOutputMode;
                onChange({
                  ...settings,
                  audioOutputMode: mode,
                  aiVoiceEnabled: mode !== 'subtitles-only',
                });
              }}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            >
              <option value="subtitles-only">Normal Audio + Subtitles (Default)</option>
              <option value="dubbed">AI Dubbed Voice Only</option>
              <option value="both">AI Voice + Soft Original Audio</option>
            </select>
          </div>
        </div>
      </div>

      <div className="flex justify-end border-t border-slate-200 pt-4">
        <button
          type="button"
          onClick={() =>
            onChange({
              ...DEFAULT_USER_SETTINGS,
              processingConsentAccepted: settings.processingConsentAccepted,
            })
          }
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset Defaults
        </button>
      </div>
    </div>
  );
}
