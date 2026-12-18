const state = {
  isCapturing: false,
  tabId: null,
  status: 'idle',
  lastError: null,
  settings: null,
  isMeetMicMuted: false,
};

function extractMeetRoomId(tabUrl) {
  if (!tabUrl) return '';
  try {
    const parsed = new URL(tabUrl);
    if (!parsed.hostname.endsWith('meet.google.com')) return '';
    const code = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/')[0] || '';
    if (!code || code === 'landing' || code === 'new') return '';
    return `gmeet-${code.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  } catch {
    return '';
  }
}

async function ensureOffscreenDocument() {
  if (typeof chrome.runtime.getContexts === 'function') {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [chrome.runtime.getURL('offscreen.html')],
    });
    if (contexts.length > 0) return;
  } else if (await chrome.offscreen.hasDocument?.()) {
    return;
  }

  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['USER_MEDIA', 'AUDIO_PLAYBACK'],
    justification:
      'Capture Google Meet tab audio and run low-latency VAD/WAV chunking for Translator.',
  });
}

async function closeOffscreenDocument() {
  try {
    if (typeof chrome.runtime.getContexts === 'function') {
      const contexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
      });
      if (contexts.length === 0) return;
    }
    await chrome.offscreen.closeDocument();
  } catch {
    // Ignore if already closed
  }
}

async function sendToTab(tabId, message) {
  if (!tabId) return null;
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    // If tab was already open before extension install/reload, inject content.js dynamically
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content.js'],
      });
      return await chrome.tabs.sendMessage(tabId, message);
    } catch {
      // Tab may not allow scripting (e.g. chrome:// page)
      return null;
    }
  }
}

async function stopCapture() {
  const prevTabId = state.tabId;
  state.isCapturing = false;
  state.status = 'idle';
  state.tabId = null;

  try {
    await chrome.runtime.sendMessage({ type: 'STOP_OFFSCREEN_CAPTURE' });
  } catch {
    // Offscreen may not be running
  }
  await closeOffscreenDocument();

  if (prevTabId) {
    await sendToTab(prevTabId, { type: 'OVERLAY_STATUS', status: 'idle' });
  }
}

chrome.tabs.onRemoved.addListener((closedTabId) => {
  if (state.isCapturing && state.tabId === closedTabId) {
    void stopCapture();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'GET_STATE') {
    sendResponse({ ...state });
    return false;
  }

  if (message.type === 'START_CAPTURE') {
    (async () => {
      try {
        await stopCapture();
        state.isCapturing = true;
        state.tabId = message.tabId;
        state.status = 'initializing';
        state.lastError = null;
        state.settings = message.settings;

        await ensureOffscreenDocument();

        const meetState = await sendToTab(message.tabId, { type: 'GET_MEET_STATE' });
        const initialMeetMuted = Boolean(meetState?.muted);
        state.isMeetMicMuted = initialMeetMuted;
        const meetRoomId =
          meetState?.meetRoomId || extractMeetRoomId(message.tabUrl || '') || '';

        await sendToTab(message.tabId, {
          type: 'OVERLAY_SHOW',
          settings: message.settings,
          initialMeetMuted,
        });

        const res = await chrome.runtime.sendMessage({
          type: 'START_OFFSCREEN_CAPTURE',
          tabId: message.tabId,
          streamId: message.streamId,
          settings: message.settings,
          initialMeetMuted,
          meetRoomId,
        });

        if (res && !res.ok) {
          throw new Error(res.error || 'Failed to start offscreen capture');
        }
        sendResponse({ ok: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to start capture';
        state.isCapturing = false;
        state.status = 'error';
        state.lastError = msg;
        sendResponse({ ok: false, error: msg });
      }
    })();
    return true;
  }

  if (message.type === 'STOP_CAPTURE') {
    void stopCapture().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === 'CLEAR_SUBTITLES') {
    if (state.tabId) {
      void sendToTab(state.tabId, { type: 'OVERLAY_CLEAR' });
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'UPDATE_OVERLAY_SETTINGS') {
    state.settings = message.settings;
    if (state.tabId) {
      void sendToTab(state.tabId, {
        type: 'OVERLAY_SETTINGS',
        settings: message.settings,
      });
    }
    chrome.runtime
      .sendMessage({
        type: 'UPDATE_OFFSCREEN_SETTINGS',
        settings: message.settings,
      })
      .catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'MEET_MIC_MUTE_STATE') {
    const senderTabId = _sender?.tab?.id;
    if (!state.tabId || !senderTabId || senderTabId === state.tabId) {
      state.isMeetMicMuted = Boolean(message.muted);
      if (state.isCapturing) {
        chrome.runtime
          .sendMessage({
            type: 'SET_MEET_MIC_MUTED',
            muted: state.isMeetMicMuted,
          })
          .catch(() => {});
      }
    }
    return false;
  }

  if (message.type === 'SUBTITLE_UPDATE') {
    const targetTab = message.tabId || state.tabId;
    if (targetTab) {
      void sendToTab(targetTab, {
        type: 'OVERLAY_SUBTITLE',
        entry: message.entry,
      });
    }
    return false;
  }

  if (message.type === 'CAPTURE_STATUS') {
    state.status = message.status || message.tabStatus || state.status;
    const targetTab = message.tabId || state.tabId;
    if (targetTab) {
      void sendToTab(targetTab, {
        type: 'OVERLAY_STATUS',
        status: message.status,
        lane: message.lane,
        level: message.level,
      });
    }
    return false;
  }

  if (message.type === 'CAPTURE_ERROR') {
    state.lastError = message.error;
    const targetTab = message.tabId || state.tabId;
    if (targetTab) {
      void sendToTab(targetTab, {
        type: 'OVERLAY_ERROR',
        error: message.error,
      });
    }
    return false;
  }

  return false;
});
