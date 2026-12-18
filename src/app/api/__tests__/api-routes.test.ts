// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as getHealth } from '@/app/api/health/route';
import { POST as postTranscribe } from '@/app/api/transcribe/route';
import { DELETE as deleteTranslate, POST as postTranslate } from '@/app/api/translate/route';
import { defaultSpeechProvider } from '@/features/transcription/speech-provider';
import { defaultTranslationProvider } from '@/features/translation/translation-provider';

describe('API Route Handlers', () => {
  const originalKey = process.env.GROQ_API_KEY;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalKey === undefined) {
      delete process.env.GROQ_API_KEY;
    } else {
      process.env.GROQ_API_KEY = originalKey;
    }
  });

  it('GET /api/health reports status without ever exposing GROQ_API_KEY', async () => {
    process.env.GROQ_API_KEY = 'gsk_super_secret_test_value_12345';
    const req = new NextRequest('http://localhost:3000/api/health');
    const res = await getHealth(req);
    const text = await res.text();
    const json = JSON.parse(text) as { groqConfigured: boolean; status: string };

    expect(res.status).toBe(200);
    expect(json.status).toBe('ok');
    expect(json.groqConfigured).toBe(true);
    expect(text).not.toContain('gsk_super_secret_test_value_12345');
  });

  it('POST /api/transcribe rejects unsupported MIME types and returns STT text for valid audio', async () => {
    const badForm = new FormData();
    badForm.append('audio', new Blob(['x'.repeat(200)], { type: 'text/plain' }), 'bad.txt');
    badForm.append('meetingId', 'room-1');
    badForm.append('speakerId', 'spk-1');

    const badReq = new NextRequest('http://localhost:3000/api/transcribe', {
      method: 'POST',
      body: badForm,
    });
    const badRes = await postTranscribe(badReq);
    expect(badRes.status).toBe(415);

    vi.spyOn(defaultSpeechProvider, 'transcribe').mockResolvedValue({
      text: 'Hello everyone, let us start.',
      detectedLanguage: 'en',
      durationSeconds: 2.1,
      processingDurationMs: 140,
      sequence: 1,
      speakerId: 'spk-1',
      meetingId: 'room-1',
      segments: [],
      model: 'whisper-large-v3-turbo',
      isLikelyEmpty: false,
    });

    const goodForm = new FormData();
    goodForm.append('audio', new Blob(['a'.repeat(512)], { type: 'audio/wav' }), 'chunk-1.wav');
    goodForm.append('meetingId', 'room-1');
    goodForm.append('speakerId', 'spk-1');
    goodForm.append('language', 'en');
    goodForm.append('sequence', '1');

    const goodReq = new NextRequest('http://localhost:3000/api/transcribe', {
      method: 'POST',
      body: goodForm,
    });
    const goodRes = await postTranscribe(goodReq);
    const goodJson = (await goodRes.json()) as { text: string; detectedLanguage: string };

    expect(goodRes.status).toBe(200);
    expect(goodJson.text).toBe('Hello everyone, let us start.');
    expect(goodJson.detectedLanguage).toBe('en');
  });

  it('POST /api/translate streams SSE events and DELETE /api/translate clears context', async () => {
    vi.spyOn(defaultTranslationProvider, 'translateStream').mockImplementation(
      async (req, onToken) => {
        onToken('हम ', 'हम ');
        onToken('शुरू करते हैं।', 'हम शुरू करते हैं।');
        return {
          originalText: req.transcript,
          translatedText: 'हम शुरू करते हैं।',
          sourceLanguage: 'en',
          targetLanguage: 'hi',
          speakerId: req.speakerId,
          sequence: req.sequence,
          timestamp: Date.now(),
          processingDurationMs: 95,
          model: 'openai/gpt-oss-20b',
        };
      },
    );

    const req = new NextRequest('http://localhost:3000/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transcript: 'Let us begin.',
        sourceLanguage: 'en',
        targetLanguage: 'hi',
        meetingId: 'room-1',
        speakerId: 'spk-1',
        sequence: 1,
      }),
    });

    const res = await postTranslate(req);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    const bodyText = await res.text();
    expect(bodyText).toContain('event: delta');
    expect(bodyText).toContain('event: done');
    expect(bodyText).toContain('हम शुरू करते हैं।');

    const delReq = new NextRequest('http://localhost:3000/api/translate?meetingId=room-1', {
      method: 'DELETE',
    });
    const delRes = await deleteTranslate(delReq);
    expect(delRes.status).toBe(200);
  });
});
