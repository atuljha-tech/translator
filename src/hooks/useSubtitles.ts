'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import type {
  ConversationTurn,
  LatencyTimestamps,
  SubtitleEntry,
  SubtitleStatus,
} from '@/types/translation';
import type { SupportedLanguage } from '@/types/audio';

const MAX_SUBTITLE_HISTORY = 24;

export function useSubtitles(contextWindowSize = 6) {
  const [subtitles, setSubtitles] = useState<SubtitleEntry[]>([]);
  const contextRef = useRef<ConversationTurn[]>([]);

  const upsertSubtitle = useCallback(
    (
      id: string,
      patch: Partial<SubtitleEntry> & {
        meetingId?: string;
        speakerId?: string;
        speakerName?: string;
        isLocal?: boolean;
        sequence?: number;
      },
    ) => {
      const now = Date.now();
      setSubtitles((prev) => {
        const index = prev.findIndex((item) => item.id === id);
        if (index === -1) {
          const created: SubtitleEntry = {
            id,
            meetingId: patch.meetingId ?? '',
            speakerId: patch.speakerId ?? '',
            speakerName: patch.speakerName ?? 'Participant',
            isLocal: patch.isLocal ?? true,
            sequence: patch.sequence ?? 0,
            originalText: patch.originalText ?? '',
            translatedText: patch.translatedText ?? '',
            sourceLanguage: patch.sourceLanguage ?? 'auto',
            targetLanguage: patch.targetLanguage ?? 'hi',
            status: patch.status ?? 'transcribing',
            isProvisional: patch.isProvisional ?? true,
            errorMessage: patch.errorMessage,
            createdAt: now,
            updatedAt: now,
            timestamps: patch.timestamps ?? {},
          };
          return [...prev, created].slice(-MAX_SUBTITLE_HISTORY);
        }

        const existing = prev[index];
        const nextTimestamps: LatencyTimestamps = {
          ...existing.timestamps,
          ...(patch.timestamps ?? {}),
        };
        const updated: SubtitleEntry = {
          ...existing,
          ...patch,
          timestamps: nextTimestamps,
          updatedAt: now,
        };
        const copy = [...prev];
        copy[index] = updated;
        return copy;
      });
    },
    [],
  );

  const finalizeSubtitle = useCallback(
    (
      id: string,
      data: {
        originalText: string;
        translatedText: string;
        sourceLanguage: string;
        targetLanguage: SupportedLanguage;
        speakerId: string;
        speakerName: string;
        status?: SubtitleStatus;
        isProvisional?: boolean;
        timestamps?: Partial<LatencyTimestamps>;
      },
    ) => {
      const renderedAt = Date.now();
      upsertSubtitle(id, {
        originalText: data.originalText,
        translatedText: data.translatedText,
        sourceLanguage: data.sourceLanguage,
        targetLanguage: data.targetLanguage,
        status: data.status ?? 'final',
        isProvisional: data.isProvisional ?? false,
        errorMessage: undefined,
        timestamps: {
          ...(data.timestamps ?? {}),
          subtitleRendered: renderedAt,
        },
      });

      if (data.translatedText.trim()) {
        const turn: ConversationTurn = {
          speakerId: data.speakerId,
          speakerName: data.speakerName,
          sourceLanguage: data.sourceLanguage,
          targetLanguage: data.targetLanguage,
          originalText: data.originalText,
          translatedText: data.translatedText,
          timestamp: renderedAt,
        };
        contextRef.current = [...contextRef.current, turn].slice(
          -Math.max(1, Math.min(contextWindowSize, 10)),
        );
      }
    },
    [contextWindowSize, upsertSubtitle],
  );

  const getContextTurns = useCallback((): ConversationTurn[] => {
    return contextRef.current.slice(-Math.max(0, Math.min(contextWindowSize, 10)));
  }, [contextWindowSize]);

  const removeSubtitle = useCallback((id: string) => {
    setSubtitles((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearSubtitles = useCallback(() => {
    setSubtitles([]);
    contextRef.current = [];
  }, []);

  const latestLocal = useMemo(() => {
    for (let i = subtitles.length - 1; i >= 0; i -= 1) {
      if (subtitles[i].isLocal) return subtitles[i];
    }
    return null;
  }, [subtitles]);

  const latestRemote = useMemo(() => {
    for (let i = subtitles.length - 1; i >= 0; i -= 1) {
      if (!subtitles[i].isLocal) return subtitles[i];
    }
    return null;
  }, [subtitles]);

  return {
    latestLocal,
    latestRemote,
    subtitles,
    upsertSubtitle,
    finalizeSubtitle,
    getContextTurns,
    removeSubtitle,
    clearSubtitles,
  };
}
