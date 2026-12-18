# Translator — Real-Time Hindi ↔ English AI Meeting Translator

**Translator** is a low-latency, bidirectional **Hindi ↔ English** (including Hinglish and conversational idioms) real-time meeting translator built with **Next.js App Router**, **TypeScript**, **WebRTC**, **Web Audio API (`AudioWorklet`)**, **Groq AI**, and a **Chrome Extension (Manifest V3)** for **Google Meet**.

Each participant chooses only **their own comfortable language** (`English` or `Hindi`). Speech is transcribed once, kept private per participant, and translated automatically into every listener's chosen language with a clean, Google Meet-inspired white-mode two-box caption UI.

---

## Key Features

- **Multi-Participant Live Meetings (`/meeting/[roomId]`)**
  - Supports **2, 3, 4, 5, 6+ participants** in the same room via native **WebRTC peer-to-peer mesh** (`RTCPeerConnection` + `RTCDataChannel` + Perfect Negotiation + ICE restart recovery) and server-coordinated signaling (`/api/rooms/[roomId]` SSE + POST).
  - Independent audio pipeline per participant — delays or retries for one speaker never block others.
- **Single Comfortable Language & Strict Participant Privacy**
  - Each participant selects only the language they speak and want to read (`English` or `Hindi`).
  - Participant preferences are stored server-side on join/update and **redacted from remote peers** in `/api/rooms/[roomId]` JSON/SSE responses and UI cards, so no participant sees what language anyone else chose.
- **Movie-Style Two-Box Live Captions (`You` & `Others`)**
  - **`You` box:** Displays what you spoke immediately in your language without unnecessary translation overhead.
  - **`Others` box:** Displays remote speech automatically translated into your comfortable language with streaming updates (`delta` SSE) and auto-clearing after pauses so old captions don't clutter the screen.
  - Clean captions by default (optional **Original** toggle, **History** view, and optional **AI Voice** playback).
- **Google Meet Chrome Extension (`extension/`, Manifest V3)**
  - Captures Google Meet tab audio (all remote speakers via `chrome.tabCapture` + Offscreen Document) alongside your microphone (`lane: mic` / `lane: tab`).
  - **Google Meet Mute Sync:** Watches Google Meet's microphone mute state (`data-is-muted` / `aria-label` via `MutationObserver`) so your speech is **only transcribed when unmuted** in Meet (`Muted in Meet` status shown when muted).
  - Works with both `http://localhost:3000` and deployed `https://...` Translator backend URLs.
- **Low-Latency Audio & Groq AI Pipeline**
  - `AudioWorklet` (`public/worklets/pcm-capture-processor.js`) captures mono PCM audio, resamples to `16 kHz` WAV, runs RMS Voice Activity Detection (VAD), suppresses silence, flushes early on natural pauses, and preserves `200–400 ms` overlap.
  - Sequence-based overlap reconciliation & duplicate prevention (`transcript-reconciler.ts`), bounded per-speaker async queues, LRU translation caching, rolling conversation context, and automatic Groq Whisper model fallback (`whisper-large-v3-turbo` ↔ `whisper-large-v3`) on rate limits (`429`).
- **Developer Latency Diagnostics**
  - Built-in diagnostics panel (`LatencyDashboard.tsx`) tracking capture, chunk completion, STT latency, translation latency, end-to-end latency, average, P50, P95, queue depth, and backpressure drops.

---

## Tech Stack

- **Frontend & Backend:** Next.js `16.5.1` (App Router), React `19`, TypeScript (strict mode), Tailwind CSS, Lucide Icons
- **Real-Time Media & Signaling:** Native WebRTC (`RTCPeerConnection`, `RTCDataChannel`), Server-Sent Events (`/api/rooms/[roomId]`), replaceable `SignalingTransport` (`RoomApiSignalingTransport` & `BroadcastChannelSignalingTransport`)
- **Audio Capture:** Web Audio API (`AudioContext`, `AudioWorkletNode`, `ScriptProcessorNode` fallback), `16 kHz` mono PCM-16 WAV encoding
- **AI Providers (Server-Side Only):**
  - Speech-to-Text: Groq Audio Transcriptions (`whisper-large-v3-turbo`, `whisper-large-v3` fallback)
  - Conversational Translation: Groq Chat Completions (configurable, e.g. `openai/gpt-oss-20b`, SSE streaming)
- **Chrome Extension:** Manifest V3 (`tabCapture`, `offscreen`, `activeTab`, `storage`, `scripting`)
- **Testing:** Vitest, React Testing Library, Playwright

---

## Architecture Pipeline

```text
Microphone / WebRTC Remote Track / Google Meet Tab Audio
   │
   ▼
AudioWorklet (16 kHz mono PCM) + RMS Voice Activity Detection (VAD)
   │  (Silence suppressed; Meet mute state drops mic frames)
   ▼
Overlapping WAV Chunking (2–4s max / natural-pause flush / 350ms overlap)
   │
   ▼
Bounded Per-Speaker Queue ──► POST /api/transcribe (Groq Whisper + fallback)
   │
   ▼
Overlap Reconciliation & Hallucination Filtering
   │
   ├─► Local ("You") ──────────────────────────────────► Box 1: You
   │
   └─► Remote ("Others") ──► Clause Coalescing ──► POST /api/translate (SSE) ──► Box 2: Others
```

---

## Project Structure

```text
translator/
├── extension/                       # Chrome MV3 extension for Google Meet
│   ├── manifest.json
│   ├── background.js                # Tab capture, offscreen lifecycle, Meet mute relay
│   ├── content.js                   # Floating white-mode two-box overlay + Meet mic observer
│   ├── offscreen.js                 # Dual audio pipelines (tab + mic), WAV chunking, SSE client
│   ├── popup.html / popup.js        # Language selection, server URL, capture controls
│   └── mic-permission.html / .js    # One-time extension mic permission flow
├── public/worklets/
│   └── pcm-capture-processor.js     # AudioWorklet PCM frame capture
├── src/
│   ├── app/
│   │   ├── page.tsx                 # Landing page (/)
│   │   ├── meeting/page.tsx         # Create / Join meeting (/meeting)
│   │   ├── meeting/[roomId]/page.tsx# Live multi-participant meeting (/meeting/[roomId])
│   │   ├── settings/page.tsx        # Preferences & audio configuration (/settings)
│   │   └── api/
│   │       ├── health/route.ts      # GET /api/health
│   │       ├── rooms/[roomId]/route.ts # Multi-peer registry, signaling relay & SSE stream
│   │       ├── transcribe/route.ts  # POST /api/transcribe (Groq STT)
│   │       └── translate/route.ts   # POST/DELETE /api/translate (Groq LLM + SSE + cleanup)
│   ├── components/
│   │   ├── diagnostics/             # LatencyDashboard
│   │   ├── meeting/                 # MeetingRoom, MeetingControls, ParticipantCard, SubtitlePanel, etc.
│   │   └── settings/                # LanguageSelector, TranslationSettings
│   ├── features/
│   │   ├── audio/                   # AudioCapturePipeline, VAD, WAV encoder, Browser TTS
│   │   ├── meeting/                 # WebRTCManager mesh, SignalingTransport, MeetingRoomStore
│   │   ├── transcription/           # GroqSpeechRecognitionProvider, reconciler, bounded queue
│   │   └── translation/             # GroqTranslationProvider, prompt rules, LRU cache, context window
│   ├── hooks/                       # useMeeting, useAudioCapture, useSubtitles, useLatency
│   ├── lib/                         # Groq config/client, CORS, rate limit, logger, validation
│   └── types/                       # Shared TypeScript interfaces
└── e2e/
    └── meeting.spec.ts              # Playwright 3-tab WebRTC & pipeline E2E tests
```

---

## Local Setup & Running

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment variables**

   Copy `.env.example` to `.env.local`:

   ```bash
   cp .env.example .env.local
   ```

   Update `.env.local` (never commit `.env.local`; `GROQ_API_KEY` stays strictly server-side):

   ```env
   GROQ_API_KEY=your_groq_api_key_here
   GROQ_STT_MODEL=whisper-large-v3-turbo
   GROQ_TRANSLATION_MODEL=openai/gpt-oss-20b
   ```

3. **Start the development server**

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

4. **Test the built-in multi-participant meeting**
   - Visit [http://localhost:3000/meeting](http://localhost:3000/meeting) to create a room, enter your name, pick your comfortable language (`English` or `Hindi`), and accept the audio processing notice.
   - Share or open the same `/meeting/<roomId>` URL in additional browser tabs/windows with different names and comfortable languages.
   - Unmute your microphone and speak — your sentence appears in **`You`**, while remote participants receive translated captions in **`Others`** in their chosen language.

---

## Using Translator with Google Meet (Chrome Extension)

1. Ensure the Translator server is running locally (`http://localhost:3000`) or deployed to a public HTTPS URL.
2. Open Chrome and navigate to `chrome://extensions`.
3. Enable **Developer mode**, click **Load unpacked**, and select the `extension/` folder.
4. Join a **Google Meet** call (`https://meet.google.com/...`).
5. Click the **Translator** extension icon:
   - Choose **My Comfortable Language (`English` or `Hindi`)**.
   - Click **Allow Mic** once if you want your own spoken words displayed in Box 1 (`You`).
   - Verify the Server URL (`http://localhost:3000` locally or your deployed `https://...` URL) shows **Groq Ready**.
   - Click **Start Translating This Tab**.
6. Mute/unmute normally inside Google Meet — when you are muted in Meet, the **`You`** box pauses microphone transcription (`Muted in Meet`) and resumes when you unmute.

---

## Deploying & Sharing with Friends

1. **Host the Next.js Backend**
   - Deploy this repository to **Vercel**, **Render**, or **Railway**.
   - Add `GROQ_API_KEY`, `GROQ_STT_MODEL`, and `GROQ_TRANSLATION_MODEL` in your hosting provider's Environment Variables.
   - *Note:* Google Meet extension endpoints (`/api/transcribe`, `/api/translate`, `/api/health`) work on **Vercel** as well as stateful Node hosts. For the standalone `/meeting/[roomId]` multi-participant room registry, a persistent Node runtime (such as Render or Railway) keeps the in-memory room store shared across all users; on Vercel, serverless instances do not share process memory across warm containers.
2. **Distribute the Chrome Extension via a 1-Click Link (No "Load unpacked" needed)**
   - Modern Chrome blocks installing `.crx` or `.zip` extensions downloaded from arbitrary links without Developer Mode.
   - Set your hosted `https://...` backend URL as the default `serverUrl` in `extension/popup.html` and `extension/popup.js`, zip the `extension/` folder (`zip -r translator-extension.zip extension/`), and publish it on the **Chrome Web Store Developer Dashboard** with visibility set to **Unlisted** (or **Public**).
   - Share the Chrome Web Store install link — anyone can add it to Chrome in one click and immediately translate Google Meet tabs.

---

## API Reference

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/health` | `GET` | Returns application status and whether `GROQ_API_KEY` is configured (never exposes the key). Add `?models=1` to query live Groq account models. |
| `/api/transcribe` | `POST` | `multipart/form-data` audio chunk (`wav`/`webm`/`ogg`/`mp4`, max 10 MB) -> Groq Whisper transcription + normalized language detection. |
| `/api/translate` | `POST` | JSON payload (`transcript`, `sourceLanguage`, `targetLanguage`, `meetingId`, `speakerId`, rolling `context`) -> SSE stream (`delta` / `done`) or JSON translation. |
| `/api/translate` | `DELETE` | Clears rolling conversation context for `?meetingId=...` when a meeting ends. |
| `/api/rooms/[roomId]` | `GET` / `POST` | In-memory room registry and SSE signaling stream (`snapshot`, `join`, `participant-state`, WebRTC `offer`/`answer`/`ice-candidate`, `transcript-broadcast`, `leave`) with remote `preferredLanguage` redaction. |

---

## Verification & Testing

```bash
npm run typecheck   # TypeScript strict check (tsc --noEmit)
npm run lint        # ESLint
npm test            # Vitest unit & route tests
npm run build       # Production Next.js build
npm run test:e2e    # Playwright multi-tab WebRTC & audio pipeline E2E tests
```

---

## Security & Privacy Notes

- `GROQ_API_KEY` is read exclusively on the server and never exposed in client bundles or API responses.
- Audio uploads are size-bounded (`100 B` – `10 MB`) and MIME-validated; raw audio and transcripts are not persisted to a database by default.
- Participant language preferences are redacted from remote peer payloads in `/api/rooms/[roomId]`.
- Error handling degrades gracefully if Groq rate-limits or times out so active calls stay uninterrupted.
