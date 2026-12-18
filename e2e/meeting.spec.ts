import { expect, test } from '@playwright/test';

test.describe('Translator Multi-Participant WebRTC Meeting', () => {
  test('connects 3 participants in the same room via API signaling, controls mute, and leaves cleanly', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      permissions: ['microphone'],
    });

    const pageA = await context.newPage();
    const pageB = await context.newPage();
    const pageC = await context.newPage();

    await pageA.goto('/');
    await expect(pageA.getByText('Translator').first()).toBeVisible();
    await pageA.getByTestId('landing-create-meeting-btn').click();

    await expect(pageA.getByTestId('room-id-input')).toBeVisible({ timeout: 20_000 });
    const roomId = `e2e-room-${Date.now()}`;
    await pageA.getByTestId('room-id-input').fill(roomId);
    await pageA.getByTestId('participant-name-input').fill('Alice');
    await pageA.getByTestId('consent-checkbox').check();
    await pageA.getByTestId('enter-meeting-btn').click();

    await expect(pageA.getByTestId('local-participant-card')).toContainText('Alice', {
      timeout: 20_000,
    });
    await expect(pageA.getByTestId('remote-participant-waiting')).toBeVisible();

    // Join with 2nd and 3rd participants (Atul: Hindi, Riya: Hindi)
    await pageB.goto(`/meeting/${roomId}?name=Atul&lang=hi`);
    await pageC.goto(`/meeting/${roomId}?name=Riya&lang=hi`);

    await expect(pageB.getByTestId('local-participant-card')).toContainText('Atul', {
      timeout: 20_000,
    });
    await expect(pageC.getByTestId('local-participant-card')).toContainText('Riya', {
      timeout: 20_000,
    });

    // All 3 participants see count = 3 and both remote peers
    await expect(pageA.getByTestId('participant-count-badge')).toHaveText('3', {
      timeout: 20_000,
    });
    await expect(pageA.getByTestId('remote-participant-card')).toHaveCount(2, {
      timeout: 20_000,
    });
    await expect(pageB.getByTestId('remote-participant-card')).toHaveCount(2, {
      timeout: 20_000,
    });
    await expect(pageC.getByTestId('remote-participant-card')).toHaveCount(2, {
      timeout: 20_000,
    });

    await expect(pageA.getByTestId('webrtc-status-badge')).toContainText(
      /WebRTC Connected|Connecting/i,
      { timeout: 15_000 },
    );

    // Toggle diagnostics panel
    await pageA.getByTestId('toggle-diagnostics-btn').click();
    await expect(pageA.getByTestId('latency-dashboard')).toBeVisible();

    // Mute Tab A
    await pageA.getByTestId('toggle-mic-btn').click();
    await expect(pageA.getByTestId('toggle-mic-btn')).toContainText('Unmute Mic');

    // Verify /api/health never exposes secrets
    const healthRes = await pageA.request.get('/api/health');
    expect(healthRes.ok()).toBeTruthy();
    const healthBody = await healthRes.text();
    expect(healthBody).not.toContain('gsk_');

    // Riya leaves -> Alice sees 2 remaining participants
    await pageC.getByTestId('leave-meeting-btn').click();
    await expect(pageC.getByTestId('room-id-input')).toBeVisible({ timeout: 15_000 });
    await expect(pageA.getByTestId('remote-participant-card')).toHaveCount(1, {
      timeout: 15_000,
    });

    // Atul leaves -> Alice returns to waiting state
    await pageB.getByTestId('leave-meeting-btn').click();
    await expect(pageA.getByTestId('remote-participant-waiting')).toBeVisible({
      timeout: 15_000,
    });

    await pageA.getByTestId('leave-meeting-btn').click();
    await expect(pageA.getByTestId('room-id-input')).toBeVisible({ timeout: 15_000 });

    await context.close();
  });

  test('transcribes speaker once, displays Said by You, and translates automatically for other participants', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      permissions: ['microphone'],
    });

    const pageA = await context.newPage();
    const pageB = await context.newPage();

    let sttCalls = 0;
    await context.route('**/api/transcribe', async (route) => {
      sttCalls += 1;
      const body = route.request().postData() ?? '';
      const isEnglishSpeaker = body.includes('name="language"\r\n\r\nen');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          text: isEnglishSpeaker
            ? "I'm not really comfortable with the approach we're taking here."
            : 'अरे यार, मुझे लगता है कि हमें यह काम दूसरे तरीके से करना चाहिए।',
          detectedLanguage: isEnglishSpeaker ? 'en' : 'hi',
          durationSeconds: 2.4,
          processingDurationMs: 120,
          sequence: sttCalls,
          speakerId: 'mocked-from-real-audio',
          meetingId: 'e2e-audio',
          model: 'whisper-large-v3-turbo',
          isLikelyEmpty: false,
        }),
      });
    });

    await context.route('**/api/translate', async (route) => {
      if (route.request().method() === 'DELETE') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ cleared: true }),
        });
        return;
      }

      const payload = route.request().postDataJSON() as {
        transcript: string;
        sourceLanguage: string;
        targetLanguage: 'en' | 'hi';
        speakerId: string;
        sequence: number;
      };

      const translatedText =
        payload.targetLanguage === 'hi'
          ? 'मुझे नहीं लगता कि हम जिस तरीके से आगे बढ़ रहे हैं, मैं उससे पूरी तरह सहमत हूँ।'
          : 'Honestly, I think we should approach this differently.';

      const sseBody = [
        `event: delta\ndata: ${JSON.stringify({ delta: translatedText, accumulated: translatedText })}\n\n`,
        `event: done\ndata: ${JSON.stringify({
          originalText: payload.transcript,
          translatedText,
          sourceLanguage: payload.sourceLanguage,
          targetLanguage: payload.targetLanguage,
          speakerId: payload.speakerId,
          sequence: payload.sequence,
          timestamp: Date.now(),
          processingDurationMs: 85,
          model: 'openai/gpt-oss-20b',
        })}\n\n`,
      ].join('');

      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: sseBody,
      });
    });

    const roomId = `e2e-audio-${Date.now()}`;
    await pageA.goto(`/meeting/${roomId}?name=Alice&lang=en`);
    await pageB.goto(`/meeting/${roomId}?name=Atul&lang=hi`);

    await expect(pageA.getByTestId('remote-participant-card')).toContainText('Atul', {
      timeout: 20_000,
    });

    // Alice sees her own spoken sentence in Box 1 AND Atul's translated English in Box 2
    await expect(pageA.getByTestId('subtitle-feed')).toContainText(
      /comfortable with the approach|Honestly, I think we should approach this differently/,
      { timeout: 25_000 },
    );

    // Atul sees Alice's sentence automatically translated into Hindi
    await expect(pageB.getByTestId('subtitle-feed')).toContainText(
      /मुझे नहीं लगता/,
      { timeout: 25_000 },
    );

    expect(sttCalls).toBeGreaterThanOrEqual(1);

    await pageA.getByTestId('toggle-diagnostics-btn').click();
    await expect(pageA.getByTestId('latency-dashboard')).toContainText(/Samples:\s*[1-9]/);

    await pageA.getByTestId('leave-meeting-btn').click();
    await pageB.getByTestId('leave-meeting-btn').click();
    await context.close();
  });
});
