import type { PublicParticipant, SignalingMessage } from '@/types/meeting';

/**
 * Replaceable signaling transport abstraction.
 * Supports both server-backed SSE+POST room matching (multi-user, multi-device)
 * and BroadcastChannel for same-origin tab communication.
 */
export interface SignalingTransport {
  connect(roomId: string, localParticipant?: PublicParticipant): void;
  send(message: SignalingMessage): void;
  subscribe(listener: (message: SignalingMessage) => void): () => void;
  disconnect(): void;
}

export class BroadcastChannelSignalingTransport implements SignalingTransport {
  private channel: BroadcastChannel | null = null;
  private roomId: string | null = null;
  private listeners = new Set<(message: SignalingMessage) => void>();

  connect(roomId: string): void {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
      return;
    }
    if (this.channel && this.roomId === roomId) {
      return;
    }

    this.disconnect();
    this.roomId = roomId;
    this.channel = new BroadcastChannel(`translator-room:${roomId}`);
    this.channel.onmessage = (event: MessageEvent<SignalingMessage>) => {
      const msg = event.data;
      if (!msg || msg.roomId !== this.roomId) return;
      for (const listener of this.listeners) {
        listener(msg);
      }
    };
  }

  send(message: SignalingMessage): void {
    this.channel?.postMessage(message);
  }

  subscribe(listener: (message: SignalingMessage) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  disconnect(): void {
    if (this.channel) {
      this.channel.onmessage = null;
      this.channel.close();
      this.channel = null;
    }
    this.roomId = null;
  }
}

/**
 * Server-backed room registry + SSE signaling transport.
 * Matches participants by roomId on the Next.js API so 3, 4, 5, 6+ people
 * can join the same meeting across tabs, browsers, or devices.
 */
export class RoomApiSignalingTransport implements SignalingTransport {
  private roomId: string | null = null;
  private participantId: string | null = null;
  private eventSource: EventSource | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<(message: SignalingMessage) => void>();
  private disposed = false;

  connect(roomId: string, localParticipant?: PublicParticipant): void {
    if (typeof window === 'undefined') return;
    if (this.roomId === roomId && this.eventSource) return;

    this.disconnect();
    this.disposed = false;
    this.roomId = roomId;
    this.participantId = localParticipant?.participantId ?? null;

    if (!this.participantId || !localParticipant) return;

    const url = `/api/rooms/${encodeURIComponent(roomId)}?stream=1&participantId=${encodeURIComponent(
      this.participantId,
    )}`;
    const es = new EventSource(url);
    this.eventSource = es;

    es.onmessage = (event: MessageEvent<string>) => {
      if (this.disposed) return;
      try {
        const parsed = JSON.parse(event.data) as SignalingMessage;
        for (const listener of this.listeners) {
          listener(parsed);
        }
      } catch {
        // Ignore malformed SSE events
      }
    };

    // Register participant in the room and get everyone already in the room
    void fetch(`/api/rooms/${encodeURIComponent(roomId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'join',
        participant: localParticipant,
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { participants?: PublicParticipant[] } | null) => {
        if (this.disposed || !data?.participants) return;
        const snapshot: SignalingMessage = {
          type: 'snapshot',
          roomId,
          senderId: 'server',
          timestamp: Date.now(),
          participants: data.participants,
        };
        for (const listener of this.listeners) {
          listener(snapshot);
        }
      })
      .catch(() => {});

    this.heartbeatTimer = setInterval(() => {
      if (this.disposed || !this.roomId || !this.participantId) return;
      void fetch(`/api/rooms/${encodeURIComponent(this.roomId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'heartbeat',
          participantId: this.participantId,
        }),
      }).catch(() => {});
    }, 10_000);
  }

  send(message: SignalingMessage): void {
    if (this.disposed || !this.roomId) return;

    if (message.type === 'join') {
      void fetch(`/api/rooms/${encodeURIComponent(this.roomId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'join',
          participant: message.participant,
        }),
      }).catch(() => {});
      return;
    }

    if (message.type === 'leave') {
      void fetch(`/api/rooms/${encodeURIComponent(this.roomId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'leave',
          participantId: message.senderId,
        }),
        keepalive: true,
      }).catch(() => {});
      return;
    }

    void fetch(`/api/rooms/${encodeURIComponent(this.roomId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
    }).catch(() => {});
  }

  subscribe(listener: (message: SignalingMessage) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  disconnect(): void {
    this.disposed = true;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    this.roomId = null;
    this.participantId = null;
  }
}
