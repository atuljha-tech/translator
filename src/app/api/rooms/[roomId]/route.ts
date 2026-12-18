import { NextRequest, NextResponse } from 'next/server';
import { meetingRoomStore } from '@/features/meeting/room-store';
import { CORS_HEADERS, corsPreflightResponse, withCorsNextHeaders } from '@/lib/utils/cors';
import { sanitizeIdentifier } from '@/lib/utils/validation';
import type { PublicParticipant, SignalingMessage } from '@/types/meeting';

export function OPTIONS(): NextResponse {
  return corsPreflightResponse();
}

/**
 * GET /api/rooms/[roomId]
 * - Without ?stream=1: returns JSON list of participants currently in the room.
 * - With ?stream=1&participantId=...: opens SSE stream delivering room snapshots and WebRTC signaling.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ roomId: string }> },
): Promise<Response> {
  const { roomId: rawRoomId } = await context.params;
  const roomId = sanitizeIdentifier(rawRoomId, '');
  if (!roomId) {
    return withCorsNextHeaders(
      NextResponse.json({ error: 'Invalid roomId' }, { status: 400 }),
    );
  }

  const wantsStream = request.nextUrl.searchParams.get('stream') === '1';
  const participantId = sanitizeIdentifier(
    request.nextUrl.searchParams.get('participantId'),
    '',
  );

  if (!wantsStream) {
    const participants = meetingRoomStore.getParticipants(roomId, participantId || undefined);
    return withCorsNextHeaders(
      NextResponse.json(
        {
          roomId,
          participantCount: participants.length,
          participants,
        },
        {
          status: 200,
          headers: { 'Cache-Control': 'no-store' },
        },
      ),
    );
  }

  if (!participantId) {
    return withCorsNextHeaders(
      NextResponse.json(
        { error: 'participantId is required for SSE stream' },
        { status: 400 },
      ),
    );
  }

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let keepAliveTimer: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const sendEvent = (event: string, data: unknown) => {
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
          );
        } catch {
          // Stream already closed
        }
      };

      const existing = meetingRoomStore.getParticipants(roomId, participantId);
      sendEvent('message', {
        type: 'snapshot',
        roomId,
        senderId: 'server',
        timestamp: Date.now(),
        participants: existing,
      } satisfies SignalingMessage);

      unsubscribe = meetingRoomStore.subscribe(roomId, participantId, (msg) => {
        sendEvent('message', msg);
      });

      keepAliveTimer = setInterval(() => {
        meetingRoomStore.heartbeat(roomId, participantId);
        try {
          controller.enqueue(encoder.encode(': keepalive\n\n'));
        } catch {
          // Ignore
        }
      }, 10_000);

      request.signal.addEventListener(
        'abort',
        () => {
          if (keepAliveTimer) clearInterval(keepAliveTimer);
          unsubscribe?.();
          try {
            controller.close();
          } catch {
            // Already closed
          }
        },
        { once: true },
      );
    },
    cancel() {
      if (keepAliveTimer) clearInterval(keepAliveTimer);
      unsubscribe?.();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      ...CORS_HEADERS,
    },
  });
}

/**
 * POST /api/rooms/[roomId]
 * Handles room join (returning current room participants), heartbeat, leave, and signaling relay.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ roomId: string }> },
): Promise<NextResponse> {
  const { roomId: rawRoomId } = await context.params;
  const roomId = sanitizeIdentifier(rawRoomId, '');
  if (!roomId) {
    return withCorsNextHeaders(
      NextResponse.json({ error: 'Invalid roomId' }, { status: 400 }),
    );
  }

  let body: {
    action?: string;
    participant?: PublicParticipant;
    participantId?: string;
    message?: SignalingMessage;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return withCorsNextHeaders(
      NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 }),
    );
  }

  if (body.action === 'join' && body.participant) {
    const safeId = sanitizeIdentifier(body.participant.participantId, '');
    if (!safeId) {
      return withCorsNextHeaders(
        NextResponse.json({ error: 'Invalid participantId' }, { status: 400 }),
      );
    }
    const cleanParticipant: PublicParticipant = {
      ...body.participant,
      participantId: safeId,
    };
    const participants = meetingRoomStore.joinRoom(roomId, cleanParticipant);
    return withCorsNextHeaders(
      NextResponse.json({ roomId, participants }, { status: 200 }),
    );
  }

  if (body.action === 'heartbeat' && body.participantId) {
    meetingRoomStore.heartbeat(roomId, sanitizeIdentifier(body.participantId, ''));
    return withCorsNextHeaders(NextResponse.json({ ok: true }, { status: 200 }));
  }

  if (body.action === 'leave' && body.participantId) {
    meetingRoomStore.leaveRoom(roomId, sanitizeIdentifier(body.participantId, ''));
    return withCorsNextHeaders(NextResponse.json({ ok: true }, { status: 200 }));
  }

  if (body.message) {
    meetingRoomStore.relayMessage(roomId, {
      ...body.message,
      roomId,
    });
    return withCorsNextHeaders(NextResponse.json({ relayed: true }, { status: 200 }));
  }

  return withCorsNextHeaders(
    NextResponse.json({ error: 'Unsupported room action' }, { status: 400 }),
  );
}
