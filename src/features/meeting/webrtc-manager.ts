import type {
  DataChannelMessage,
  ParticipantInfo,
  PeerConnectionStatus,
  PublicParticipant,
  SignalingMessage,
  TranscriptBroadcastPayload,
} from '@/types/meeting';
import type { SignalingTransport } from './signaling-manager';

export interface WebRTCManagerCallbacks {
  onRemoteParticipant: (participant: ParticipantInfo) => void;
  onRemoteParticipantRemoved: (participantId: string) => void;
  onRemoteStream: (participantId: string, stream: MediaStream) => void;
  onConnectionStateChange: (participantId: string, state: PeerConnectionStatus) => void;
  onDataMessage?: (fromParticipantId: string, message: DataChannelMessage) => void;
  onError: (message: string) => void;
}

export interface WebRTCManagerOptions {
  roomId: string;
  localParticipant: PublicParticipant;
  signaling: SignalingTransport;
  callbacks: WebRTCManagerCallbacks;
}

interface PeerContext {
  participantId: string;
  pc: RTCPeerConnection;
  dataChannel: RTCDataChannel | null;
  remoteStream: MediaStream | null;
  pendingCandidates: RTCIceCandidateInit[];
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
}

const RTC_CONFIGURATION: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

/**
 * Multi-peer WebRTC mesh manager supporting 2, 3, 4, 5, 6+ participants
 * in the same meeting room using independent Perfect Negotiation per peer pair.
 */
export class WebRTCManager {
  private readonly roomId: string;
  private localParticipant: PublicParticipant;
  private readonly signaling: SignalingTransport;
  private readonly callbacks: WebRTCManagerCallbacks;

  private readonly peers = new Map<string, PeerContext>();
  private localStream: MediaStream | null = null;
  private unsubscribeSignaling: (() => void) | null = null;
  private disposed = false;

  constructor(options: WebRTCManagerOptions) {
    this.roomId = options.roomId;
    this.localParticipant = options.localParticipant;
    this.signaling = options.signaling;
    this.callbacks = options.callbacks;
  }

  start(localStream: MediaStream | null): void {
    if (this.disposed) return;
    this.localStream = localStream;

    this.unsubscribeSignaling = this.signaling.subscribe((msg) => {
      void this.handleSignalingMessage(msg);
    });
    this.signaling.connect(this.roomId, this.localParticipant);
  }

  updateLocalStream(stream: MediaStream | null): void {
    this.localStream = stream;
    if (!stream) return;

    for (const ctx of this.peers.values()) {
      const existingSenders = ctx.pc.getSenders();
      for (const track of stream.getAudioTracks()) {
        const existing = existingSenders.find((s) => s.track?.kind === 'audio');
        if (existing) {
          void existing.replaceTrack(track);
        } else {
          ctx.pc.addTrack(track, stream);
        }
      }
    }
  }

  updateLocalState(partial: Partial<PublicParticipant>): void {
    this.localParticipant = {
      ...this.localParticipant,
      ...partial,
    };

    this.signaling.send({
      type: 'participant-state',
      roomId: this.roomId,
      senderId: this.localParticipant.participantId,
      timestamp: Date.now(),
      isMuted: this.localParticipant.isMuted,
      preferredLanguage: this.localParticipant.preferredLanguage,
      autoDetectLanguage: this.localParticipant.autoDetectLanguage,
      name: this.localParticipant.name,
    });
  }

  sendDataMessage(message: DataChannelMessage): void {
    const serialized = JSON.stringify(message);
    let anyUnopened = false;

    for (const ctx of this.peers.values()) {
      if (ctx.dataChannel && ctx.dataChannel.readyState === 'open') {
        try {
          ctx.dataChannel.send(serialized);
        } catch {
          anyUnopened = true;
        }
      } else {
        anyUnopened = true;
      }
    }

    // Fallback relay over room signaling if any peer's DataChannel isn't open yet
    if (anyUnopened && message.type === 'transcript-broadcast') {
      this.signaling.send({
        type: 'transcript-broadcast',
        roomId: this.roomId,
        senderId: this.localParticipant.participantId,
        timestamp: Date.now(),
        transcript: message.transcript,
      });
    }
  }

  broadcastTranscript(transcript: TranscriptBroadcastPayload): void {
    this.sendDataMessage({ type: 'transcript-broadcast', transcript });
  }

  async reconnect(peerId?: string): Promise<void> {
    const targets = peerId
      ? [this.peers.get(peerId)].filter((c): c is PeerContext => Boolean(c))
      : Array.from(this.peers.values());

    for (const ctx of targets) {
      try {
        this.callbacks.onConnectionStateChange(ctx.participantId, 'reconnecting');
        if (typeof ctx.pc.restartIce === 'function') {
          ctx.pc.restartIce();
        }
        await this.negotiate(ctx);
      } catch (err) {
        this.callbacks.onError(
          err instanceof Error ? err.message : 'Failed to recover WebRTC connection.',
        );
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    try {
      this.signaling.send({
        type: 'leave',
        roomId: this.roomId,
        senderId: this.localParticipant.participantId,
        timestamp: Date.now(),
      });
    } catch {
      // Ignore signaling send errors during teardown
    }

    this.unsubscribeSignaling?.();
    this.unsubscribeSignaling = null;

    for (const peerId of Array.from(this.peers.keys())) {
      this.closePeer(peerId);
    }
    this.signaling.disconnect();
  }

  private isPolitePeer(remoteId: string): boolean {
    return this.localParticipant.participantId < remoteId;
  }

  private ensurePeerConnection(remoteId: string): PeerContext {
    const existing = this.peers.get(remoteId);
    if (existing) {
      return existing;
    }

    const pc = new RTCPeerConnection(RTC_CONFIGURATION);
    const ctx: PeerContext = {
      participantId: remoteId,
      pc,
      dataChannel: null,
      remoteStream: null,
      pendingCandidates: [],
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      reconnectTimer: null,
    };
    this.peers.set(remoteId, ctx);

    if (!this.isPolitePeer(remoteId)) {
      this.attachDataChannel(ctx, pc.createDataChannel('subtitles', { ordered: true }));
    } else {
      pc.ondatachannel = (event) => {
        if (event.channel.label === 'subtitles') {
          this.attachDataChannel(ctx, event.channel);
        }
      };
    }

    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        pc.addTrack(track, this.localStream);
      }
    } else {
      pc.addTransceiver('audio', { direction: 'recvonly' });
    }

    pc.onicecandidate = (event) => {
      if (!event.candidate || this.disposed) return;
      this.signaling.send({
        type: 'ice-candidate',
        roomId: this.roomId,
        senderId: this.localParticipant.participantId,
        targetId: remoteId,
        timestamp: Date.now(),
        candidate: event.candidate.toJSON(),
      });
    };

    pc.ontrack = (event) => {
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      ctx.remoteStream = stream;
      this.callbacks.onRemoteStream(remoteId, stream);
    };

    pc.onnegotiationneeded = () => {
      if (!this.isPolitePeer(remoteId)) {
        void this.negotiate(ctx);
      }
    };

    pc.onconnectionstatechange = () => {
      const mapped = mapConnectionState(pc.connectionState);
      this.callbacks.onConnectionStateChange(remoteId, mapped);
      if (pc.connectionState === 'failed') {
        this.scheduleIceRestart(ctx);
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'disconnected') {
        this.callbacks.onConnectionStateChange(remoteId, 'reconnecting');
        this.scheduleIceRestart(ctx);
      } else if (
        pc.iceConnectionState === 'connected' ||
        pc.iceConnectionState === 'completed'
      ) {
        if (ctx.reconnectTimer) {
          clearTimeout(ctx.reconnectTimer);
          ctx.reconnectTimer = null;
        }
        this.callbacks.onConnectionStateChange(remoteId, 'connected');
      } else if (pc.iceConnectionState === 'failed') {
        this.callbacks.onConnectionStateChange(remoteId, 'failed');
        this.scheduleIceRestart(ctx);
      }
    };

    return ctx;
  }

  private attachDataChannel(ctx: PeerContext, channel: RTCDataChannel): void {
    ctx.dataChannel = channel;
    channel.onmessage = (event: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(event.data) as DataChannelMessage;
        this.callbacks.onDataMessage?.(ctx.participantId, parsed);
      } catch {
        // Ignore malformed frames
      }
    };
  }

  private scheduleIceRestart(ctx: PeerContext): void {
    if (ctx.reconnectTimer || this.disposed) return;
    ctx.reconnectTimer = setTimeout(() => {
      ctx.reconnectTimer = null;
      if (!this.disposed && !this.isPolitePeer(ctx.participantId)) {
        void this.reconnect(ctx.participantId);
      }
    }, 1500);
  }

  private async negotiate(ctx: PeerContext): Promise<void> {
    if (ctx.makingOffer || this.disposed) return;
    try {
      ctx.makingOffer = true;
      await ctx.pc.setLocalDescription();
      if (!ctx.pc.localDescription) return;
      this.signaling.send({
        type: 'offer',
        roomId: this.roomId,
        senderId: this.localParticipant.participantId,
        targetId: ctx.participantId,
        timestamp: Date.now(),
        sdp: ctx.pc.localDescription.toJSON(),
      });
    } catch (err) {
      this.callbacks.onError(
        err instanceof Error ? err.message : 'WebRTC negotiation failed.',
      );
    } finally {
      ctx.makingOffer = false;
    }
  }

  private async handleSignalingMessage(msg: SignalingMessage): Promise<void> {
    if (this.disposed) return;
    if (msg.senderId === this.localParticipant.participantId) return;

    if ('targetId' in msg && msg.targetId !== this.localParticipant.participantId) {
      return;
    }

    switch (msg.type) {
      case 'snapshot': {
        for (const p of msg.participants) {
          if (p.participantId === this.localParticipant.participantId) continue;
          const existing = this.peers.get(p.participantId);
          this.callbacks.onRemoteParticipant({
            ...p,
            isLocal: false,
            connectionState: existing
              ? mapConnectionState(existing.pc.connectionState)
              : 'connecting',
          });
          const ctx = this.ensurePeerConnection(p.participantId);
          if (
            !this.isPolitePeer(p.participantId) &&
            ctx.pc.signalingState === 'stable'
          ) {
            void this.negotiate(ctx);
          }
        }
        break;
      }

      case 'join': {
        const remoteId = msg.participant.participantId;
        if (remoteId === this.localParticipant.participantId) return;

        this.callbacks.onRemoteParticipant({
          ...msg.participant,
          isLocal: false,
          connectionState: 'connecting',
        });

        this.signaling.send({
          type: 'welcome',
          roomId: this.roomId,
          senderId: this.localParticipant.participantId,
          targetId: remoteId,
          timestamp: Date.now(),
          participant: this.localParticipant,
        });

        const ctx = this.ensurePeerConnection(remoteId);
        if (!this.isPolitePeer(remoteId) && ctx.pc.signalingState === 'stable') {
          void this.negotiate(ctx);
        }
        break;
      }

      case 'welcome': {
        const remoteId = msg.participant.participantId;
        if (remoteId === this.localParticipant.participantId) return;

        this.callbacks.onRemoteParticipant({
          ...msg.participant,
          isLocal: false,
          connectionState: 'connecting',
        });

        const ctx = this.ensurePeerConnection(remoteId);
        if (!this.isPolitePeer(remoteId) && ctx.pc.signalingState === 'stable') {
          void this.negotiate(ctx);
        }
        break;
      }

      case 'participant-state': {
        const ctx = this.peers.get(msg.senderId);
        this.callbacks.onRemoteParticipant({
          participantId: msg.senderId,
          name: msg.name,
          preferredLanguage: msg.preferredLanguage,
          autoDetectLanguage: msg.autoDetectLanguage,
          isMuted: msg.isMuted,
          isSpeaking: false,
          audioLevel: 0,
          isLocal: false,
          connectionState: ctx
            ? mapConnectionState(ctx.pc.connectionState)
            : 'connecting',
          joinedAt: Date.now(),
        });
        break;
      }

      case 'transcript-broadcast': {
        // Relay delivered over signaling fallback (deduplicated downstream by subtitleId)
        this.callbacks.onDataMessage?.(msg.senderId, {
          type: 'transcript-broadcast',
          transcript: msg.transcript,
        });
        break;
      }

      case 'offer': {
        const ctx = this.ensurePeerConnection(msg.senderId);
        const polite = this.isPolitePeer(msg.senderId);
        const readyForOffer =
          !ctx.makingOffer &&
          (ctx.pc.signalingState === 'stable' || ctx.isSettingRemoteAnswerPending);
        const offerCollision = !readyForOffer;

        ctx.ignoreOffer = !polite && offerCollision;
        if (ctx.ignoreOffer) return;

        try {
          if (offerCollision && ctx.pc.signalingState !== 'stable') {
            await Promise.all([
              ctx.pc.setLocalDescription({ type: 'rollback' }),
              ctx.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp)),
            ]);
          } else {
            await ctx.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          }

          await this.flushPendingCandidates(ctx);
          await ctx.pc.setLocalDescription();
          if (ctx.pc.localDescription) {
            this.signaling.send({
              type: 'answer',
              roomId: this.roomId,
              senderId: this.localParticipant.participantId,
              targetId: msg.senderId,
              timestamp: Date.now(),
              sdp: ctx.pc.localDescription.toJSON(),
            });
          }
        } catch (err) {
          this.callbacks.onError(
            err instanceof Error ? err.message : 'Failed to handle WebRTC offer.',
          );
        }
        break;
      }

      case 'answer': {
        const ctx = this.peers.get(msg.senderId);
        if (!ctx) return;
        try {
          ctx.isSettingRemoteAnswerPending = true;
          await ctx.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          await this.flushPendingCandidates(ctx);
        } catch (err) {
          this.callbacks.onError(
            err instanceof Error ? err.message : 'Failed to handle WebRTC answer.',
          );
        } finally {
          ctx.isSettingRemoteAnswerPending = false;
        }
        break;
      }

      case 'ice-candidate': {
        const ctx = this.peers.get(msg.senderId);
        if (!ctx || ctx.ignoreOffer) return;

        if (!ctx.pc.remoteDescription) {
          ctx.pendingCandidates.push(msg.candidate);
          return;
        }

        try {
          await ctx.pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
        } catch {
          // Ignore stale ICE candidates
        }
        break;
      }

      case 'leave': {
        if (this.peers.has(msg.senderId)) {
          this.closePeer(msg.senderId);
          this.callbacks.onRemoteParticipantRemoved(msg.senderId);
        }
        break;
      }
    }
  }

  private async flushPendingCandidates(ctx: PeerContext): Promise<void> {
    if (ctx.pendingCandidates.length === 0) return;
    const queue = [...ctx.pendingCandidates];
    ctx.pendingCandidates = [];
    for (const candidate of queue) {
      try {
        await ctx.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore stale candidates
      }
    }
  }

  private closePeer(peerId: string): void {
    const ctx = this.peers.get(peerId);
    if (!ctx) return;
    this.peers.delete(peerId);

    if (ctx.reconnectTimer) {
      clearTimeout(ctx.reconnectTimer);
      ctx.reconnectTimer = null;
    }
    if (ctx.dataChannel) {
      ctx.dataChannel.onmessage = null;
      ctx.dataChannel.close();
      ctx.dataChannel = null;
    }
    ctx.pc.onicecandidate = null;
    ctx.pc.ontrack = null;
    ctx.pc.ondatachannel = null;
    ctx.pc.onnegotiationneeded = null;
    ctx.pc.onconnectionstatechange = null;
    ctx.pc.oniceconnectionstatechange = null;
    ctx.pc.close();
  }
}

function mapConnectionState(state: RTCPeerConnectionState): PeerConnectionStatus {
  switch (state) {
    case 'connected':
      return 'connected';
    case 'connecting':
    case 'new':
      return 'connecting';
    case 'disconnected':
      return 'reconnecting';
    case 'failed':
      return 'failed';
    case 'closed':
      return 'disconnected';
  }
}
