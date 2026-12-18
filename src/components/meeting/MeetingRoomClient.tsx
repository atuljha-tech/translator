'use client';

import { useParams, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { MeetingRoom } from '@/components/meeting/MeetingRoom';
import {
  loadParticipantName,
  loadUserSettings,
} from '@/lib/settings/settings-storage';
import { isSupportedLanguage, sanitizeIdentifier } from '@/lib/utils/validation';
import type { SupportedLanguage } from '@/types/audio';
import type { MeetingSessionConfig } from '@/types/meeting';

function getTabParticipantId(roomId: string): string {
  const fallback = `user-${Math.random().toString(36).slice(2, 8)}`;
  if (typeof window === 'undefined') return fallback;

  const key = `translator:tab-pid:${roomId}`;
  try {
    const existing = window.sessionStorage.getItem(key);
    if (existing) return existing;
    const created = `user-${Math.random().toString(36).slice(2, 8)}`;
    window.sessionStorage.setItem(key, created);
    return created;
  } catch {
    return fallback;
  }
}

export function MeetingRoomClient() {
  const params = useParams<{ roomId: string }>();
  const searchParams = useSearchParams();

  const roomId = sanitizeIdentifier(params?.roomId, 'default-room');

  const [clientState, setClientState] = useState<{
    session: MeetingSessionConfig;
    languageOverride?: SupportedLanguage;
  } | null>(null);

  useEffect(() => {
    const storedSettings = loadUserSettings();
    const langParam = searchParams.get('lang') ?? searchParams.get('pref');
    const nameParam = searchParams.get('name')?.trim();

    const languageOverride = isSupportedLanguage(langParam) ? langParam : undefined;
    const preferredLanguage = languageOverride ?? storedSettings.preferredLanguage;

    const participantId = getTabParticipantId(roomId);
    const savedName = loadParticipantName();
    const participantName =
      nameParam || savedName || `Speaker ${participantId.slice(-4).toUpperCase()}`;

    const sessionConfig: MeetingSessionConfig = {
      roomId,
      participantId,
      participantName,
      preferredLanguage,
      autoDetectLanguage: storedSettings.autoDetectLanguage,
    };

    // Defer reading sessionStorage/localStorage until mount so SSR and client hydration match.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setClientState({
      session: sessionConfig,
      languageOverride,
    });
  }, [roomId, searchParams]);

  if (!clientState) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f8f9fa] text-sm text-[#5f6368]">
        Connecting to Translator room…
      </div>
    );
  }

  return (
    <MeetingRoom
      session={clientState.session}
      languageOverride={clientState.languageOverride}
    />
  );
}
