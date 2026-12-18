'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrowserSpeechSynthesisTts } from '@/features/audio/tts-engine';
import { RoomApiSignalingTransport } from '@/features/meeting/signaling-manager';
import { WebRTCManager } from '@/features/meeting/webrtc-manager';
import { TranscriptReconciler } from '@/features/transcription/transcript-reconciler';
import { TranscriptionPipelineClient } from '@/features/transcription/transcription-service';
import { QueueBackpressureError } from '@/features/transcription/transcription-queue';
import { TranslationPipelineClient } from '@/features/translation/translation-service';
import { computeLatencySample } from '@/lib/utils/latency';
import { normalizeLanguageCode } from '@/lib/utils/validation';
import type { AudioChunkPayload, AudioPipelineStatus, VadConfig } from '@/types/audio';
import type {
  MeetingError,
  MeetingSessionConfig,
  ParticipantInfo,
  PeerConnectionStatus,
  TranscriptBroadcastPayload,
} from '@/types/meeting';
import type { UserSettings } from '@/types/settings';
import type { SubtitleEntry } from '@/types/translation';
import { useAudioCapture } from './useAudioCapture';
import { useLatency } from './useLatency';
import { useSubtitles } from './useSubtitles';

export interface UseMeetingOptions {
  session: MeetingSessionConfig;
  settings: UserSettings;
  onSettingsChange: (next: UserSettings) => void;
}

function attachStreamLevelMeter(
  stream: MediaStream,
  threshold: number,
  onLevel: (level: number, isSpeaking: boolean) => void,
): () => void {
  try {
    const AudioCtx = window.AudioContext;
    const ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);

    const timer = setInterval(() => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) {
        const v = (data[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / data.length);
      onLevel(Math.min(1, rms * 8), rms >= threshold);
    }, 120);

    return () => {
      clearInterval(timer);
      source.disconnect();
      void ctx.close().catch(() => {});
    };
  } catch {
    return () => {};
  }
}

export function useMeeting({ session, settings }: UseMeetingOptions) {
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const [remoteParticipantsMap, setRemoteParticipantsMap] = useState<
    Record<string, ParticipantInfo>
  >({});
  const [isMuted, setIsMuted] = useState(false);
  const [isRemoteMutedByUser, setIsRemoteMutedByUser] = useState(false);
  const [isAiVoiceSpeaking, setIsAiVoiceSpeaking] = useState(false);
  const [micPermission, setMicPermission] = useState<
    'pending' | 'granted' | 'denied' | 'unavailable'
  >('pending');
  const [localPipelineStatus, setLocalPipelineStatus] =
    useState<AudioPipelineStatus>('idle');
  const [degradedModeMessage, setDegradedModeMessage] = useState<string | null>(null);
  const [errors, setErrors] = useState<MeetingError[]>([]);
  const [hasLeft, setHasLeft] = useState(false);

  const [localParticipant, setLocalParticipant] = useState<ParticipantInfo>(() => ({
    participantId: session.participantId,
    name: session.participantName,
    preferredLanguage: settings.preferredLanguage,
    autoDetectLanguage: settings.autoDetectLanguage,
    isLocal: true,
    isMuted: false,
    isSpeaking: false,
    audioLevel: 0,
    connectionState: 'waiting',
    joinedAt: Date.now(),
  }));

  const settingsRef = useRef<UserSettings>(settings);
  const localStreamRef = useRef<MediaStream | null>(null);
  const webrtcRef = useRef<WebRTCManager | null>(null);
  const ttsRef = useRef<BrowserSpeechSynthesisTts | null>(null);
  const reconcilerRef = useRef<TranscriptReconciler>(new TranscriptReconciler());
  const sttClientRef = useRef<TranscriptionPipelineClient | null>(null);
  const translationClientRef = useRef<TranslationPipelineClient | null>(null);
  const cooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remoteMetersRef = useRef<Map<string, () => void>>(new Map());
  const seenBroadcastsRef = useRef<Map<string, string>>(new Map());
  const pendingFragmentRef = useRef<
    Map<
      string,
      {
        subtitleId: string;
        meetingId: string;
        speakerId: string;
        speakerName: string;
        sequence: number;
        text: string;
        sourceLanguage: string;
        captureTimestamp?: number;
        chunkCompletedTimestamp?: number;
        sttRequestStart?: number;
        sttResponseComplete?: number;
        timer: ReturnType<typeof setTimeout>;
      }
    >
  >(new Map());

  const scheduleCooldownClear = useCallback((ms: number) => {
    if (cooldownTimerRef.current) {
      clearTimeout(cooldownTimerRef.current);
    }
    cooldownTimerRef.current = setTimeout(() => {
      cooldownTimerRef.current = null;
      setDegradedModeMessage(null);
    }, Math.max(1000, ms + 250));
  }, []);

  useEffect(() => {
    settingsRef.current = settings;
    if (!settings.aiVoiceEnabled || settings.audioOutputMode === 'subtitles-only') {
      ttsRef.current?.stop();
    }
  }, [settings]);

  const {
    latestLocal,
    latestRemote,
    subtitles,
    upsertSubtitle,
    finalizeSubtitle,
    getContextTurns,
    removeSubtitle,
    clearSubtitles,
  } = useSubtitles(settings.contextWindowSize);

  const {
    samples: latencySamples,
    summary: latencySummary,
    droppedChunks,
    recordSample,
    incrementDropped,
    resetLatency,
  } = useLatency();

  const {
    startSpeakerCapture,
    setSpeakerPaused,
    updateAllVadConfig,
    stopAllCaptures,
  } = useAudioCapture();

  const pushError = useCallback(
    (scope: MeetingError['scope'], message: string, recoverable = true) => {
      setErrors((prev) => {
        const filtered = prev.filter((e) => e.scope !== scope);
        const entry: MeetingError = {
          id: `${scope}-${Date.now()}`,
          scope,
          message,
          recoverable,
          timestamp: Date.now(),
        };
        return [...filtered.slice(-3), entry];
      });
    },
    [],
  );

  const dismissError = useCallback((id: string) => {
    setErrors((prev) => prev.filter((e) => e.id !== id));
  }, []);

  const vadConfig: VadConfig = useMemo(
    () => ({
      rmsThreshold: settings.vadThreshold,
      hangoverMs: 500,
      minSpeechMs: 650,
      chunkDurationMs: settings.chunkDurationMs,
      overlapMs: settings.overlapMs,
      sampleRate: 16_000,
    }),
    [settings.vadThreshold, settings.chunkDurationMs, settings.overlapMs],
  );

  useEffect(() => {
    updateAllVadConfig(vadConfig);
  }, [vadConfig, updateAllVadConfig]);

  const resolveLocalCaptureLanguages = useCallback(() => {
    const s = settingsRef.current;
    return {
      sourceLanguage: s.autoDetectLanguage ? ('auto' as const) : s.preferredLanguage,
      targetLanguage: s.preferredLanguage,
    };
  }, []);

  const runTranslation = useCallback(
    async (params: {
      subtitleId: string;
      meetingId: string;
      speakerId: string;
      speakerName: string;
      isLocal: boolean;
      sequence: number;
      originalText: string;
      sourceLanguage: string;
      targetLanguage: 'en' | 'hi';
      isLikelyIncomplete: boolean;
      captureTimestamp?: number;
      chunkCompletedTimestamp?: number;
      sttRequestStart?: number;
      sttResponseComplete?: number;
    }) => {
      const translationClient = translationClientRef.current;
      if (!translationClient) return;

      const translationRequestStart = Date.now();
      upsertSubtitle(params.subtitleId, {
        meetingId: params.meetingId,
        speakerId: params.speakerId,
        speakerName: params.speakerName,
        isLocal: params.isLocal,
        sequence: params.sequence,
        originalText: params.originalText,
        sourceLanguage: params.sourceLanguage,
        targetLanguage: params.targetLanguage,
        status: 'translating',
        isProvisional: true,
        timestamps: {
          audioCaptureStart: params.captureTimestamp,
          chunkCompleted: params.chunkCompletedTimestamp,
          sttRequestStart: params.sttRequestStart,
          sttResponseComplete: params.sttResponseComplete,
          translationRequestStart,
        },
      });

      try {
        let firstTokenTimestamp: number | undefined;
        const result = await translationClient.enqueueTranslation(
          {
            transcript: params.originalText,
            sourceLanguage: params.sourceLanguage,
            targetLanguage: params.targetLanguage,
            meetingId: params.meetingId,
            speakerId: params.speakerId,
            speakerName: params.speakerName,
            sequence: params.sequence,
            context: getContextTurns(),
            model: settingsRef.current.translationModel,
          },
          {
            onFirstToken: () => {
              firstTokenTimestamp = Date.now();
              upsertSubtitle(params.subtitleId, {
                status: 'streaming',
                isProvisional: true,
                timestamps: {
                  translationFirstToken: firstTokenTimestamp,
                },
              });
            },
            onDelta: (accumulated) => {
              upsertSubtitle(params.subtitleId, {
                translatedText: accumulated,
                status: 'streaming',
                isProvisional: true,
              });
            },
          },
        );

        const translationComplete = Date.now();
        const timestamps = {
          audioCaptureStart: params.captureTimestamp,
          chunkCompleted: params.chunkCompletedTimestamp,
          sttRequestStart: params.sttRequestStart,
          sttResponseComplete: params.sttResponseComplete,
          translationRequestStart,
          translationFirstToken: firstTokenTimestamp,
          translationComplete,
          subtitleRendered: translationComplete,
        };

        finalizeSubtitle(params.subtitleId, {
          originalText: params.originalText,
          translatedText: result.translatedText,
          sourceLanguage: result.sourceLanguage,
          targetLanguage: result.targetLanguage,
          speakerId: params.speakerId,
          speakerName: params.speakerName,
          status: 'final',
          isProvisional: params.isLikelyIncomplete,
          timestamps,
        });

        recordSample(params.subtitleId, params.speakerName, timestamps);
        setDegradedModeMessage(null);

        const s = settingsRef.current;
        if (
          !params.isLocal &&
          s.aiVoiceEnabled &&
          s.audioOutputMode !== 'subtitles-only' &&
          result.translatedText.trim()
        ) {
          ttsRef.current?.speak({
            id: params.subtitleId,
            text: result.translatedText,
            language: result.targetLanguage,
            rate: s.aiVoiceRate,
          });
        }
      } catch (err) {
        if (err instanceof QueueBackpressureError) {
          return;
        }
        const message =
          err instanceof Error ? err.message : 'Translation service unavailable';
        setDegradedModeMessage(
          `Translation degraded: ${message}. Live audio remains active.`,
        );
        upsertSubtitle(params.subtitleId, {
          status: 'error',
          isProvisional: false,
          errorMessage: message,
        });
      }
    },
    [finalizeSubtitle, getContextTurns, recordSample, upsertSubtitle],
  );

  const handleIncomingBroadcast = useCallback(
    (payload: TranscriptBroadcastPayload) => {
      if (payload.speakerId === session.participantId) return;

      const dedupeKey = `${payload.id}:${payload.isProvisional ? 'p' : 'f'}`;
      if (seenBroadcastsRef.current.get(dedupeKey) === payload.text) {
        return;
      }
      seenBroadcastsRef.current.set(dedupeKey, payload.text);
      if (seenBroadcastsRef.current.size > 100) {
        const oldest = seenBroadcastsRef.current.keys().next().value;
        if (oldest !== undefined) seenBroadcastsRef.current.delete(oldest);
      }

      const myLanguage = settingsRef.current.preferredLanguage;
      const sourceLang = normalizeLanguageCode(payload.sourceLanguage);

      // If speaker's sentence is still provisional while waiting for completion, show provisional original
      if (payload.isProvisional) {
        upsertSubtitle(payload.id, {
          meetingId: payload.meetingId,
          speakerId: payload.speakerId,
          speakerName: payload.speakerName,
          isLocal: false,
          sequence: payload.sequence,
          originalText: payload.text,
          translatedText: sourceLang === myLanguage ? payload.text : '',
          sourceLanguage: sourceLang,
          targetLanguage: myLanguage,
          status: 'transcribing',
          isProvisional: true,
        });
        return;
      }

      // Same comfortable language -> zero translation needed!
      if (sourceLang === myLanguage) {
        const now = Date.now();
        const timestamps = {
          audioCaptureStart: payload.captureTimestamp,
          chunkCompleted: payload.chunkCompletedTimestamp,
          sttRequestStart: payload.sttRequestStart,
          sttResponseComplete: payload.sttResponseComplete,
          subtitleRendered: now,
        };
        upsertSubtitle(payload.id, {
          meetingId: payload.meetingId,
          speakerId: payload.speakerId,
          speakerName: payload.speakerName,
          isLocal: false,
          sequence: payload.sequence,
          originalText: payload.text,
          translatedText: payload.text,
          sourceLanguage: sourceLang,
          targetLanguage: myLanguage,
          status: 'final',
          isProvisional: false,
          timestamps,
        });
        recordSample(payload.id, payload.speakerName, timestamps);
        return;
      }

      // Different comfortable language -> automatically translate into listener's language
      void runTranslation({
        subtitleId: payload.id,
        meetingId: payload.meetingId,
        speakerId: payload.speakerId,
        speakerName: payload.speakerName,
        isLocal: false,
        sequence: payload.sequence,
        originalText: payload.text,
        sourceLanguage: sourceLang,
        targetLanguage: myLanguage,
        isLikelyIncomplete: false,
        captureTimestamp: payload.captureTimestamp,
        chunkCompletedTimestamp: payload.chunkCompletedTimestamp,
        sttRequestStart: payload.sttRequestStart,
        sttResponseComplete: payload.sttResponseComplete,
      });
    },
    [recordSample, runTranslation, session.participantId, upsertSubtitle],
  );

  const emitLocalTranscript = useCallback(
    (params: {
      subtitleId: string;
      meetingId: string;
      speakerId: string;
      speakerName: string;
      sequence: number;
      text: string;
      sourceLanguage: string;
      isProvisional: boolean;
      captureTimestamp?: number;
      chunkCompletedTimestamp?: number;
      sttRequestStart?: number;
      sttResponseComplete?: number;
    }) => {
      const now = Date.now();
      const myLang = settingsRef.current.preferredLanguage;
      const timestamps = {
        audioCaptureStart: params.captureTimestamp,
        chunkCompleted: params.chunkCompletedTimestamp,
        sttRequestStart: params.sttRequestStart,
        sttResponseComplete: params.sttResponseComplete,
        subtitleRendered: now,
      };

      // Update Box 1 ("Said by You") immediately
      upsertSubtitle(params.subtitleId, {
        meetingId: params.meetingId,
        speakerId: params.speakerId,
        speakerName: params.speakerName,
        isLocal: true,
        sequence: params.sequence,
        originalText: params.text,
        translatedText: params.text,
        sourceLanguage: params.sourceLanguage,
        targetLanguage: myLang,
        status: params.isProvisional ? 'transcribing' : 'final',
        isProvisional: params.isProvisional,
        timestamps,
      });

      if (!params.isProvisional) {
        const sample = computeLatencySample(
          params.subtitleId,
          params.speakerName,
          timestamps,
        );
        if (sample.sttLatencyMs !== null) {
          recordSample(params.subtitleId, params.speakerName, timestamps);
        }
      }

      // Broadcast once to every peer in the room so each translates into their own language
      webrtcRef.current?.broadcastTranscript({
        id: params.subtitleId,
        meetingId: params.meetingId,
        speakerId: params.speakerId,
        speakerName: params.speakerName,
        sequence: params.sequence,
        text: params.text,
        sourceLanguage: params.sourceLanguage,
        isProvisional: params.isProvisional,
        captureTimestamp: params.captureTimestamp,
        chunkCompletedTimestamp: params.chunkCompletedTimestamp,
        sttRequestStart: params.sttRequestStart,
        sttResponseComplete: params.sttResponseComplete,
      });
    },
    [recordSample, upsertSubtitle],
  );

  const handleLocalAudioChunk = useCallback(
    async (payload: AudioChunkPayload) => {
      const sttClient = sttClientRef.current;
      if (!sttClient) return;

      const { metadata } = payload;
      const subtitleId = `${metadata.speakerId}:${metadata.sequence}`;
      const sttRequestStart = Date.now();

      try {
        const sttResult = await sttClient.enqueueChunk(
          payload,
          settingsRef.current.sttModel,
        );
        const sttResponseComplete = Date.now();
        setDegradedModeMessage(null);
        setErrors((prev) => prev.filter((e) => e.scope !== 'transcription'));

        if (sttResult.isLikelyEmpty || !sttResult.text.trim()) {
          return;
        }

        const reconciled = reconcilerRef.current.reconcile({
          speakerId: metadata.speakerId,
          sequence: metadata.sequence,
          text: sttResult.text,
          timestamp: sttResponseComplete,
        });

        if (!reconciled.accepted || !reconciled.reconciledText) {
          return;
        }

        const detectedSource = sttResult.detectedLanguage
          ? normalizeLanguageCode(sttResult.detectedLanguage)
          : settingsRef.current.preferredLanguage;

        const existingPending = pendingFragmentRef.current.get(metadata.speakerId);
        let activeSubtitleId = subtitleId;
        let combinedText = reconciled.reconciledText;
        let captureAnchor = metadata.captureTimestamp;
        let sttStartAnchor = sttRequestStart;

        if (existingPending) {
          clearTimeout(existingPending.timer);
          pendingFragmentRef.current.delete(metadata.speakerId);
          activeSubtitleId = existingPending.subtitleId;
          combinedText = `${existingPending.text} ${reconciled.reconciledText}`
            .replace(/\s+/g, ' ')
            .trim();
          captureAnchor = existingPending.captureTimestamp ?? captureAnchor;
          sttStartAnchor = existingPending.sttRequestStart ?? sttStartAnchor;
        }

        const wordCount = combinedText.split(/\s+/).filter(Boolean).length;
        const hasTerminalPunctuation = /[.!?।…]$/.test(combinedText);
        const shouldWaitForCompletion =
          wordCount < 4 && !hasTerminalPunctuation && !existingPending;

        if (shouldWaitForCompletion) {
          emitLocalTranscript({
            subtitleId: activeSubtitleId,
            meetingId: metadata.meetingId,
            speakerId: metadata.speakerId,
            speakerName: metadata.speakerName,
            sequence: metadata.sequence,
            text: combinedText,
            sourceLanguage: detectedSource,
            isProvisional: true,
            captureTimestamp: captureAnchor,
            chunkCompletedTimestamp: metadata.chunkCompletedTimestamp,
            sttRequestStart: sttStartAnchor,
            sttResponseComplete,
          });

          const timer = setTimeout(() => {
            const buffered = pendingFragmentRef.current.get(metadata.speakerId);
            if (!buffered) return;
            pendingFragmentRef.current.delete(metadata.speakerId);
            emitLocalTranscript({
              subtitleId: buffered.subtitleId,
              meetingId: buffered.meetingId,
              speakerId: buffered.speakerId,
              speakerName: buffered.speakerName,
              sequence: buffered.sequence,
              text: buffered.text,
              sourceLanguage: buffered.sourceLanguage,
              isProvisional: false,
              captureTimestamp: buffered.captureTimestamp,
              chunkCompletedTimestamp: buffered.chunkCompletedTimestamp,
              sttRequestStart: buffered.sttRequestStart,
              sttResponseComplete: buffered.sttResponseComplete,
            });
          }, 1800);

          pendingFragmentRef.current.set(metadata.speakerId, {
            subtitleId: activeSubtitleId,
            meetingId: metadata.meetingId,
            speakerId: metadata.speakerId,
            speakerName: metadata.speakerName,
            sequence: metadata.sequence,
            text: combinedText,
            sourceLanguage: detectedSource,
            captureTimestamp: captureAnchor,
            chunkCompletedTimestamp: metadata.chunkCompletedTimestamp,
            sttRequestStart: sttStartAnchor,
            sttResponseComplete,
            timer,
          });
          return;
        }

        emitLocalTranscript({
          subtitleId: activeSubtitleId,
          meetingId: metadata.meetingId,
          speakerId: metadata.speakerId,
          speakerName: metadata.speakerName,
          sequence: metadata.sequence,
          text: combinedText,
          sourceLanguage: detectedSource,
          isProvisional: false,
          captureTimestamp: captureAnchor,
          chunkCompletedTimestamp: metadata.chunkCompletedTimestamp,
          sttRequestStart: sttStartAnchor,
          sttResponseComplete,
        });
      } catch (err) {
        if (err instanceof QueueBackpressureError) {
          if (err.message.includes('cooldown')) {
            setDegradedModeMessage(`${err.message}. Live audio call remains active.`);
            const remaining = sttClient.getRemainingCooldownMs();
            if (remaining > 0) {
              scheduleCooldownClear(remaining);
            }
          }
          return;
        }
        const message =
          err instanceof Error ? err.message : 'Speech recognition error';
        if (message.toLowerCase().includes('rate limit')) {
          const remaining = Math.max(sttClient.getRemainingCooldownMs(), 7000);
          setDegradedModeMessage(
            `Groq free-tier rate limit reached — pausing STT for ${Math.ceil(remaining / 1000)}s while keeping call audio live.`,
          );
          scheduleCooldownClear(remaining);
          return;
        }
        setDegradedModeMessage(
          `Speech recognition degraded: ${message}. Live audio call remains active.`,
        );
        pushError('transcription', message, true);
      }
    },
    [emitLocalTranscript, pushError, scheduleCooldownClear],
  );

  const retrySubtitleTranslation = useCallback(
    (entry: SubtitleEntry) => {
      void runTranslation({
        subtitleId: entry.id,
        meetingId: entry.meetingId,
        speakerId: entry.speakerId,
        speakerName: entry.speakerName,
        isLocal: entry.isLocal,
        sequence: entry.sequence,
        originalText: entry.originalText,
        sourceLanguage: entry.sourceLanguage,
        targetLanguage: entry.targetLanguage,
        isLikelyIncomplete: entry.isProvisional,
        captureTimestamp: entry.timestamps.audioCaptureStart,
        chunkCompletedTimestamp: entry.timestamps.chunkCompleted,
        sttRequestStart: entry.timestamps.sttRequestStart,
        sttResponseComplete: entry.timestamps.sttResponseComplete,
      });
    },
    [runTranslation],
  );

  useEffect(() => {
    const pendingFragments = pendingFragmentRef.current;
    const remoteMeters = remoteMetersRef.current;
    let active = true;

    const tts = new BrowserSpeechSynthesisTts((speaking) => {
      if (active) setIsAiVoiceSpeaking(speaking);
    });
    ttsRef.current = tts;

    const sttClient = new TranscriptionPipelineClient(() => incrementDropped(1));
    const translationClient = new TranslationPipelineClient(() => incrementDropped(1));
    sttClientRef.current = sttClient;
    translationClientRef.current = translationClient;

    const signaling = new RoomApiSignalingTransport();
    const webrtc = new WebRTCManager({
      roomId: session.roomId,
      localParticipant: {
        participantId: session.participantId,
        name: session.participantName,
        preferredLanguage: settingsRef.current.preferredLanguage,
        autoDetectLanguage: settingsRef.current.autoDetectLanguage,
        isMuted: false,
        isSpeaking: false,
        audioLevel: 0,
        joinedAt: Date.now(),
      },
      signaling,
      callbacks: {
        onRemoteParticipant: (participant) => {
          if (!active) return;
          setRemoteParticipantsMap((prev) => {
            const existing = prev[participant.participantId];
            return {
              ...prev,
              [participant.participantId]: {
                ...participant,
                audioLevel: existing?.audioLevel ?? 0,
                isSpeaking: existing?.isSpeaking ?? false,
              },
            };
          });
        },
        onRemoteParticipantRemoved: (participantId) => {
          if (!active) return;
          const stopMeter = remoteMeters.get(participantId);
          if (stopMeter) {
            stopMeter();
            remoteMeters.delete(participantId);
          }
          setRemoteParticipantsMap((prev) => {
            const copy = { ...prev };
            delete copy[participantId];
            return copy;
          });
          setRemoteStreams((prev) => {
            const copy = { ...prev };
            delete copy[participantId];
            return copy;
          });
        },
        onRemoteStream: (participantId, stream) => {
          if (!active) return;
          setRemoteStreams((prev) => ({
            ...prev,
            [participantId]: stream,
          }));

          const prevMeter = remoteMeters.get(participantId);
          if (prevMeter) prevMeter();

          const stopMeter = attachStreamLevelMeter(
            stream,
            settingsRef.current.vadThreshold,
            (level, isSpeaking) => {
              if (!active) return;
              setRemoteParticipantsMap((prev) => {
                const existing = prev[participantId];
                if (!existing) return prev;
                return {
                  ...prev,
                  [participantId]: {
                    ...existing,
                    audioLevel: level,
                    isSpeaking,
                  },
                };
              });
            },
          );
          remoteMeters.set(participantId, stopMeter);
        },
        onDataMessage: (_fromId, msg) => {
          if (!active) return;
          if (msg.type === 'transcript-broadcast') {
            handleIncomingBroadcast(msg.transcript);
          }
        },
        onConnectionStateChange: (participantId, state: PeerConnectionStatus) => {
          if (!active) return;
          setRemoteParticipantsMap((prev) => {
            const existing = prev[participantId];
            if (!existing) return prev;
            return {
              ...prev,
              [participantId]: {
                ...existing,
                connectionState: state,
              },
            };
          });
        },
        onError: (msg) => {
          if (!active) return;
          pushError('webrtc', msg, true);
        },
      },
    });
    webrtcRef.current = webrtc;

    const initMediaAndMeeting = async () => {
      let acquiredStream: MediaStream | null = null;
      if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
        try {
          acquiredStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              channelCount: 1,
            },
            video: false,
          });
          if (!active) {
            acquiredStream.getTracks().forEach((t) => t.stop());
            return;
          }
          localStreamRef.current = acquiredStream;
          setLocalStream(acquiredStream);
          setMicPermission('granted');

          await startSpeakerCapture({
            meetingId: session.roomId,
            speakerId: session.participantId,
            speakerName: session.participantName,
            isLocal: true,
            stream: acquiredStream,
            vadConfig,
            resolveLanguages: resolveLocalCaptureLanguages,
            onChunk: (chunk) => {
              void handleLocalAudioChunk(chunk);
            },
            onStatusChange: (_, status) => setLocalPipelineStatus(status),
            onLevelChange: (_, { level, isSpeaking }) => {
              setLocalParticipant((prev) => ({
                ...prev,
                audioLevel: prev.isMuted ? 0 : level,
                isSpeaking: prev.isMuted ? false : isSpeaking,
              }));
            },
            onError: (_, err) => pushError('microphone', err.message, true),
          });
        } catch (err) {
          if (!active) return;
          const errName = err instanceof DOMException ? err.name : '';
          if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
            setMicPermission('denied');
            pushError(
              'microphone',
              'Microphone permission was denied. Joined in listen-only mode.',
              true,
            );
          } else {
            setMicPermission('unavailable');
            pushError(
              'microphone',
              'No working microphone detected. Joined in listen-only mode.',
              true,
            );
          }
        }
      } else {
        setMicPermission('unavailable');
        pushError(
          'microphone',
          'Browser media capture API is unavailable in this context.',
          true,
        );
      }

      if (active) {
        webrtc.start(acquiredStream);
      }
    };

    void initMediaAndMeeting();

    const handleBeforeUnload = () => {
      webrtc.dispose();
      tts.dispose();
      void fetch(`/api/translate?meetingId=${encodeURIComponent(session.roomId)}`, {
        method: 'DELETE',
        keepalive: true,
      });
    };
    window.addEventListener('pagehide', handleBeforeUnload);

    return () => {
      active = false;
      for (const pending of pendingFragments.values()) {
        clearTimeout(pending.timer);
      }
      pendingFragments.clear();
      for (const stopMeter of remoteMeters.values()) {
        stopMeter();
      }
      remoteMeters.clear();
      if (cooldownTimerRef.current) {
        clearTimeout(cooldownTimerRef.current);
        cooldownTimerRef.current = null;
      }
      window.removeEventListener('pagehide', handleBeforeUnload);
      webrtc.dispose();
      webrtcRef.current = null;
      tts.dispose();
      ttsRef.current = null;
      sttClient.dispose();
      translationClient.dispose();
      void stopAllCaptures();
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((track) => track.stop());
        localStreamRef.current = null;
      }
    };
    // Intentionally initialize once per meeting session
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.roomId, session.participantId]);

  const remoteParticipants = useMemo(
    () =>
      Object.values(remoteParticipantsMap).sort((a, b) => a.joinedAt - b.joinedAt),
    [remoteParticipantsMap],
  );

  const overallConnectionState = useMemo<PeerConnectionStatus>(() => {
    if (remoteParticipants.length === 0) return 'waiting';
    if (remoteParticipants.some((p) => p.connectionState === 'connected')) {
      return 'connected';
    }
    if (remoteParticipants.some((p) => p.connectionState === 'connecting')) {
      return 'connecting';
    }
    if (remoteParticipants.some((p) => p.connectionState === 'reconnecting')) {
      return 'reconnecting';
    }
    return remoteParticipants[0]?.connectionState ?? 'waiting';
  }, [remoteParticipants]);

  const exposedLocalParticipant = useMemo<ParticipantInfo>(
    () => ({
      ...localParticipant,
      preferredLanguage: settings.preferredLanguage,
      autoDetectLanguage: settings.autoDetectLanguage,
      connectionState: overallConnectionState,
    }),
    [
      localParticipant,
      settings.preferredLanguage,
      settings.autoDetectLanguage,
      overallConnectionState,
    ],
  );

  useEffect(() => {
    webrtcRef.current?.updateLocalState({
      preferredLanguage: settings.preferredLanguage,
      autoDetectLanguage: settings.autoDetectLanguage,
      isMuted,
      name: session.participantName,
    });
  }, [
    settings.preferredLanguage,
    settings.autoDetectLanguage,
    isMuted,
    session.participantName,
  ]);

  const toggleMute = useCallback(() => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);

    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getAudioTracks()) {
        track.enabled = !nextMuted;
      }
    }

    setSpeakerPaused(session.participantId, nextMuted);
    setLocalPipelineStatus(nextMuted ? 'muted' : 'listening');
    setLocalParticipant((prev) => ({
      ...prev,
      isMuted: nextMuted,
      isSpeaking: nextMuted ? false : prev.isSpeaking,
      audioLevel: nextMuted ? 0 : prev.audioLevel,
    }));
    webrtcRef.current?.updateLocalState({ isMuted: nextMuted });
  }, [isMuted, session.participantId, setSpeakerPaused]);

  const toggleRemoteAudioMute = useCallback(() => {
    setIsRemoteMutedByUser((prev) => {
      const next = !prev;
      if (next) {
        ttsRef.current?.stop();
      }
      return next;
    });
  }, []);

  const unlockAiVoice = useCallback(() => {
    ttsRef.current?.unlock();
  }, []);

  const reconnectPeer = useCallback(async () => {
    await webrtcRef.current?.reconnect();
  }, []);

  const leaveMeeting = useCallback(async () => {
    if (hasLeft) return;
    setHasLeft(true);

    webrtcRef.current?.dispose();
    webrtcRef.current = null;
    ttsRef.current?.dispose();
    ttsRef.current = null;
    sttClientRef.current?.dispose();
    translationClientRef.current?.dispose();
    await stopAllCaptures();

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }
    setLocalStream(null);
    setRemoteStreams({});

    try {
      await fetch(`/api/translate?meetingId=${encodeURIComponent(session.roomId)}`, {
        method: 'DELETE',
        keepalive: true,
      });
    } catch {
      // Ignore cleanup fetch failures
    }
  }, [hasLeft, session.roomId, stopAllCaptures]);

  const getQueueStats = useCallback(() => {
    return {
      stt: sttClientRef.current?.getStats() ?? { pending: 0, active: 0 },
      translation: translationClientRef.current?.getStats() ?? { pending: 0, active: 0 },
    };
  }, []);

  return {
    localParticipant: exposedLocalParticipant,
    remoteParticipants,
    remoteStreams,
    localStream,
    isMuted,
    isRemoteMutedByUser,
    isAiVoiceSpeaking,
    micPermission,
    localPipelineStatus,
    degradedModeMessage,
    errors,
    subtitles,
    latestLocal,
    latestRemote,
    latencySamples,
    latencySummary,
    droppedChunks,
    hasLeft,
    toggleMute,
    toggleRemoteAudioMute,
    unlockAiVoice,
    reconnectPeer,
    leaveMeeting,
    retrySubtitleTranslation,
    removeSubtitle,
    clearSubtitles,
    resetLatency,
    dismissError,
    getQueueStats,
  };
}
