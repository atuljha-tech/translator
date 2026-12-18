'use client';

import { useCallback, useEffect, useRef } from 'react';
import { AudioCapturePipeline } from '@/features/audio/audio-capture';
import type { AudioChunkPayload, AudioPipelineStatus, VadConfig } from '@/types/audio';
import type { TrackLanguageResolver } from '@/types/meeting';

interface StartCaptureParams {
  meetingId: string;
  speakerId: string;
  speakerName: string;
  isLocal: boolean;
  stream: MediaStream;
  vadConfig: VadConfig;
  paused?: boolean;
  resolveLanguages: TrackLanguageResolver;
  onChunk: (payload: AudioChunkPayload) => void;
  onStatusChange?: (speakerId: string, status: AudioPipelineStatus) => void;
  onLevelChange?: (speakerId: string, info: { level: number; isSpeaking: boolean }) => void;
  onError?: (speakerId: string, error: Error) => void;
}

export function useAudioCapture() {
  const pipelinesRef = useRef<Map<string, AudioCapturePipeline>>(new Map());

  const stopSpeakerCapture = useCallback(async (speakerId: string) => {
    const existing = pipelinesRef.current.get(speakerId);
    if (!existing) return;
    pipelinesRef.current.delete(speakerId);
    await existing.stop();
  }, []);

  const startSpeakerCapture = useCallback(
    async (params: StartCaptureParams) => {
      await stopSpeakerCapture(params.speakerId);

      const pipeline = new AudioCapturePipeline({
        meetingId: params.meetingId,
        speakerId: params.speakerId,
        speakerName: params.speakerName,
        isLocal: params.isLocal,
        vadConfig: params.vadConfig,
        resolveLanguages: params.resolveLanguages,
        onChunk: params.onChunk,
        onStatusChange: (status) => params.onStatusChange?.(params.speakerId, status),
        onLevelChange: (info) => params.onLevelChange?.(params.speakerId, info),
        onError: (err) => params.onError?.(params.speakerId, err),
      });

      pipelinesRef.current.set(params.speakerId, pipeline);
      await pipeline.start(params.stream);
      if (params.paused) {
        pipeline.setPaused(true);
      }
    },
    [stopSpeakerCapture],
  );

  const setSpeakerPaused = useCallback((speakerId: string, paused: boolean) => {
    pipelinesRef.current.get(speakerId)?.setPaused(paused);
  }, []);

  const updateAllVadConfig = useCallback((vadConfig: Partial<VadConfig>) => {
    for (const pipeline of pipelinesRef.current.values()) {
      pipeline.updateVadConfig(vadConfig);
    }
  }, []);

  const stopAllCaptures = useCallback(async () => {
    const stops = Array.from(pipelinesRef.current.values()).map((p) => p.stop());
    pipelinesRef.current.clear();
    await Promise.allSettled(stops);
  }, []);

  useEffect(() => {
    return () => {
      void stopAllCaptures();
    };
  }, [stopAllCaptures]);

  return {
    startSpeakerCapture,
    stopSpeakerCapture,
    setSpeakerPaused,
    updateAllVadConfig,
    stopAllCaptures,
  };
}
