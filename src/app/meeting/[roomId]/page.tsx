import { Suspense } from 'react';
import { MeetingRoomClient } from '@/components/meeting/MeetingRoomClient';

export default function LiveMeetingPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#f8f9fa] text-sm text-[#5f6368]">
          Connecting to Translator room…
        </div>
      }
    >
      <MeetingRoomClient />
    </Suspense>
  );
}
