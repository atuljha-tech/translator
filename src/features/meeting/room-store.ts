import type { PublicParticipant, SignalingMessage } from '@/types/meeting';

interface RoomEntry {
  participants: Map<string, PublicParticipant & { lastSeenAt: number }>;
  listeners: Map<string, Set<(msg: SignalingMessage) => void>>;
}

const PARTICIPANT_TTL_MS = 35_000;

/**
 * In-memory multi-participant room registry keyed by roomId.
 * Uses globalThis so Next.js route modules share the same live room map.
 */
class MeetingRoomStore {
  private readonly rooms = new Map<string, RoomEntry>();

  getParticipants(roomId: string, viewerParticipantId?: string): PublicParticipant[] {
    const room = this.rooms.get(roomId);
    if (!room) return [];
    this.pruneStaleParticipants(roomId, room);
    return Array.from(room.participants.values()).map((p) =>
      redactForViewer(p, viewerParticipantId),
    );
  }

  joinRoom(roomId: string, participant: PublicParticipant): PublicParticipant[] {
    const room = this.ensureRoom(roomId);
    this.pruneStaleParticipants(roomId, room);

    room.participants.set(participant.participantId, {
      ...participant,
      lastSeenAt: Date.now(),
    });

    const joinEvent: SignalingMessage = {
      type: 'join',
      roomId,
      senderId: participant.participantId,
      timestamp: Date.now(),
      participant: redactForViewer(participant, undefined),
    };
    this.dispatch(roomId, joinEvent, participant.participantId);

    return Array.from(room.participants.values()).map((p) =>
      redactForViewer(p, participant.participantId),
    );
  }

  heartbeat(roomId: string, participantId: string): void {
    const room = this.rooms.get(roomId);
    const existing = room?.participants.get(participantId);
    if (existing) {
      existing.lastSeenAt = Date.now();
    }
  }

  leaveRoom(roomId: string, participantId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;

    const existed = room.participants.delete(participantId);
    room.listeners.delete(participantId);

    if (existed) {
      this.dispatch(
        roomId,
        {
          type: 'leave',
          roomId,
          senderId: participantId,
          timestamp: Date.now(),
        },
        participantId,
      );
    }

    if (room.participants.size === 0 && room.listeners.size === 0) {
      this.rooms.delete(roomId);
    }
  }

  relayMessage(roomId: string, message: SignalingMessage): void {
    const room = this.ensureRoom(roomId);

    const sender = room.participants.get(message.senderId);
    if (sender) {
      sender.lastSeenAt = Date.now();
    }

    if (message.type === 'participant-state' && sender) {
      sender.isMuted = message.isMuted;
      if (message.preferredLanguage) {
        sender.preferredLanguage = message.preferredLanguage;
      }
      sender.autoDetectLanguage = message.autoDetectLanguage;
      sender.name = message.name;
    }

    if (message.type === 'leave') {
      this.leaveRoom(roomId, message.senderId);
      return;
    }

    let outgoing: SignalingMessage = message;
    if (message.type === 'join' || message.type === 'welcome') {
      outgoing = {
        ...message,
        participant: redactForViewer(message.participant, undefined),
      };
    } else if (message.type === 'participant-state') {
      const { preferredLanguage: _hidden, ...rest } = message;
      void _hidden;
      outgoing = rest;
    }

    this.dispatch(roomId, outgoing, message.senderId);
  }

  subscribe(
    roomId: string,
    participantId: string,
    listener: (msg: SignalingMessage) => void,
  ): () => void {
    const room = this.ensureRoom(roomId);
    const set = room.listeners.get(participantId) ?? new Set();
    set.add(listener);
    room.listeners.set(participantId, set);

    return () => {
      const currentRoom = this.rooms.get(roomId);
      if (!currentRoom) return;
      const peerListeners = currentRoom.listeners.get(participantId);
      if (peerListeners) {
        peerListeners.delete(listener);
        if (peerListeners.size === 0) {
          currentRoom.listeners.delete(participantId);
        }
      }
      if (currentRoom.participants.size === 0 && currentRoom.listeners.size === 0) {
        this.rooms.delete(roomId);
      }
    };
  }

  private ensureRoom(roomId: string): RoomEntry {
    let room = this.rooms.get(roomId);
    if (!room) {
      room = {
        participants: new Map(),
        listeners: new Map(),
      };
      this.rooms.set(roomId, room);
    }
    return room;
  }

  private dispatch(
    roomId: string,
    message: SignalingMessage,
    excludeSenderId: string,
  ): void {
    const room = this.rooms.get(roomId);
    if (!room) return;

    if ('targetId' in message && message.targetId) {
      const targetListeners = room.listeners.get(message.targetId);
      if (targetListeners) {
        for (const fn of targetListeners) {
          fn(message);
        }
      }
      return;
    }

    for (const [peerId, listenerSet] of room.listeners.entries()) {
      if (peerId === excludeSenderId) continue;
      for (const fn of listenerSet) {
        fn(message);
      }
    }
  }

  private pruneStaleParticipants(roomId: string, room: RoomEntry): void {
    const now = Date.now();
    for (const [pid, info] of room.participants.entries()) {
      // Only expire participants who don't have an active SSE listener and stopped heartbeating
      const hasActiveStream = (room.listeners.get(pid)?.size ?? 0) > 0;
      if (!hasActiveStream && now - info.lastSeenAt > PARTICIPANT_TTL_MS) {
        room.participants.delete(pid);
        this.dispatch(
          roomId,
          {
            type: 'leave',
            roomId,
            senderId: pid,
            timestamp: now,
          },
          pid,
        );
      }
    }
  }
}

function redactForViewer(
  p: PublicParticipant & { lastSeenAt?: number },
  viewerParticipantId?: string,
): PublicParticipant {
  const isSelf = Boolean(viewerParticipantId && p.participantId === viewerParticipantId);
  return {
    participantId: p.participantId,
    name: p.name,
    ...(isSelf && p.preferredLanguage ? { preferredLanguage: p.preferredLanguage } : {}),
    autoDetectLanguage: p.autoDetectLanguage,
    isMuted: p.isMuted,
    isSpeaking: p.isSpeaking,
    audioLevel: p.audioLevel,
    joinedAt: p.joinedAt,
  };
}

const globalForStore = globalThis as unknown as {
  __translatorRoomStore?: MeetingRoomStore;
};

export const meetingRoomStore =
  globalForStore.__translatorRoomStore ?? new MeetingRoomStore();
globalForStore.__translatorRoomStore = meetingRoomStore;
