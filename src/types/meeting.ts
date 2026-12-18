import type { SupportedLanguage } from './audio';
import type { SubtitleEntry } from './translation';

export type PeerConnectionStatus =
  | 'waiting'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'failed';

export interface ParticipantInfo {
  participantId: string;
  name: string;
  preferredLanguage?: SupportedLanguage;
  autoDetectLanguage: boolean;
  isLocal: boolean;
  isMuted: boolean;
  isSpeaking: boolean;
  audioLevel: number;
  connectionState: PeerConnectionStatus;
  joinedAt: number;
}

export interface MeetingSessionConfig {
  roomId: string;
  participantId: string;
  participantName: string;
  preferredLanguage: SupportedLanguage;
  autoDetectLanguage: boolean;
}

export type PublicParticipant = Omit<ParticipantInfo, 'isLocal' | 'connectionState'>;

export type SignalingMessage =
  | {
      type: 'snapshot';
      roomId: string;
      senderId: string;
      timestamp: number;
      participants: PublicParticipant[];
    }
  | {
      type: 'join';
      roomId: string;
      senderId: string;
      timestamp: number;
      participant: PublicParticipant;
    }
  | {
      type: 'welcome';
      roomId: string;
      senderId: string;
      targetId: string;
      timestamp: number;
      participant: PublicParticipant;
    }
  | {
      type: 'offer';
      roomId: string;
      senderId: string;
      targetId: string;
      timestamp: number;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'answer';
      roomId: string;
      senderId: string;
      targetId: string;
      timestamp: number;
      sdp: RTCSessionDescriptionInit;
    }
  | {
      type: 'ice-candidate';
      roomId: string;
      senderId: string;
      targetId: string;
      timestamp: number;
      candidate: RTCIceCandidateInit;
    }
  | {
      type: 'participant-state';
      roomId: string;
      senderId: string;
      timestamp: number;
      isMuted: boolean;
      preferredLanguage?: SupportedLanguage;
      autoDetectLanguage: boolean;
      name: string;
    }
  | {
      type: 'transcript-broadcast';
      roomId: string;
      senderId: string;
      timestamp: number;
      transcript: TranscriptBroadcastPayload;
    }
  | {
      type: 'leave';
      roomId: string;
      senderId: string;
      timestamp: number;
    };

export interface TranscriptBroadcastPayload {
  id: string;
  meetingId: string;
  speakerId: string;
  speakerName: string;
  sequence: number;
  text: string;
  sourceLanguage: SupportedLanguage | string;
  isProvisional: boolean;
  captureTimestamp?: number;
  chunkCompletedTimestamp?: number;
  sttRequestStart?: number;
  sttResponseComplete?: number;
}

export type DataChannelMessage =
  | {
      type: 'transcript-broadcast';
      transcript: TranscriptBroadcastPayload;
    }
  | {
      type: 'subtitle-sync';
      entry: SubtitleEntry;
    };

export interface MeetingError {
  id: string;
  scope: 'microphone' | 'audio' | 'webrtc' | 'transcription' | 'translation' | 'network';
  message: string;
  recoverable: boolean;
  timestamp: number;
}

export type TrackLanguageResolver = (
  speakerId: string,
) => { sourceLanguage: SupportedLanguage | 'auto'; targetLanguage: SupportedLanguage };
