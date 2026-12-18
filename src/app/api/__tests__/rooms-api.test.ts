// @vitest-environment node
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { GET as getRoom, POST as postRoom } from '@/app/api/rooms/[roomId]/route';
import { meetingRoomStore } from '@/features/meeting/room-store';

describe('Multi-participant /api/rooms/[roomId]', () => {
  it('allows 4 participants to join the same roomId, lists existing peers, and cleans up on leave', async () => {
    const roomId = `multi-room-${Date.now()}`;
    const ctx = { params: Promise.resolve({ roomId }) };

    const joinPeer = async (id: string, name: string, lang: 'en' | 'hi') => {
      const req = new NextRequest(`http://localhost:3000/api/rooms/${roomId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'join',
          participant: {
            participantId: id,
            name,
            preferredLanguage: lang,
            autoDetectLanguage: false,
            isMuted: false,
            isSpeaking: false,
            audioLevel: 0,
            joinedAt: Date.now(),
          },
        }),
      });
      return postRoom(req, ctx);
    };

    const r1 = await joinPeer('u1', 'Alice', 'en');
    expect(r1.status).toBe(200);
    const j1 = (await r1.json()) as { participants: Array<{ name: string }> };
    expect(j1.participants).toHaveLength(1);

    const r2 = await joinPeer('u2', 'Atul', 'hi');
    const j2 = (await r2.json()) as { participants: Array<{ name: string }> };
    expect(j2.participants).toHaveLength(2);

    const r3 = await joinPeer('u3', 'Riya', 'hi');
    const j3 = (await r3.json()) as { participants: Array<{ name: string }> };
    expect(j3.participants).toHaveLength(3);

    const r4 = await joinPeer('u4', 'Sam', 'en');
    const j4 = (await r4.json()) as {
      participants: Array<{ participantId: string; name: string; preferredLanguage?: string }>;
    };
    expect(j4.participants.map((p) => p.name)).toEqual(['Alice', 'Atul', 'Riya', 'Sam']);
    // Privacy: Sam sees only Sam's preferredLanguage; remote participants' languages remain hidden
    expect(j4.participants.find((p) => p.participantId === 'u4')?.preferredLanguage).toBe('en');
    expect(j4.participants.find((p) => p.participantId === 'u2')?.preferredLanguage).toBeUndefined();

    const snapRes = await getRoom(
      new NextRequest(`http://localhost:3000/api/rooms/${roomId}`),
      ctx,
    );
    const snapJson = (await snapRes.json()) as { participantCount: number };
    expect(snapJson.participantCount).toBe(4);

    // One participant leaves -> 3 remain
    await postRoom(
      new NextRequest(`http://localhost:3000/api/rooms/${roomId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'leave', participantId: 'u2' }),
      }),
      ctx,
    );
    expect(meetingRoomStore.getParticipants(roomId)).toHaveLength(3);

    // Clean up remaining test participants
    for (const id of ['u1', 'u3', 'u4']) {
      meetingRoomStore.leaveRoom(roomId, id);
    }
    expect(meetingRoomStore.getParticipants(roomId)).toHaveLength(0);
  });
});
