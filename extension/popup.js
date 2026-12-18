const DEFAULT_SETTINGS = {
  myLanguage: 'en',
  translateMyMic: true,
  showOriginal: false,
  aiVoiceEnabled: false,
  muteRawTabAudio: false,
  serverUrl: 'http://localhost:3000',
};

const els = {
  serverBadge: document.getElementById('serverBadge'),
  myLanguage: document.getElementById('myLanguage'),
  translateMyMic: document.getElementById('translateMyMic'),
  showOriginal: document.getElementById('showOriginal'),
  aiVoiceEnabled: document.getElementById('aiVoiceEnabled'),
  serverUrl: document.getElementById('serverUrl'),
  startBtn: document.getElementById('startBtn'),
  stopBtn: document.getElementById('stopBtn'),
  clearBtn: document.getElementById('clearBtn'),
  micGrantBtn: document.getElementById('micGrantBtn'),
  statusMsg: document.getElementById('statusMsg'),
};

function showMsg(text, isError = false) {
  if (!text) {
    els.statusMsg.className = 'msg';
    els.statusMsg.textContent = '';
    return;
  }
  els.statusMsg.className = isError ? 'msg show error' : 'msg show';
  els.statusMsg.textContent = text;
}

function readSettingsFromForm() {
  const myLang = els.myLanguage.value === 'hi' ? 'hi' : 'en';
  return {
    myLanguage: myLang,
    targetLanguage: myLang,
    remoteSourceLang: 'auto',
    autoDetect: true,
    mySourceLang: myLang,
    myTargetLang: myLang,
    translateMyMic: els.translateMyMic.checked,
    showOriginal: els.showOriginal.checked,
    aiVoiceEnabled: els.aiVoiceEnabled.checked,
    muteRawTabAudio: false,
    serverUrl: els.serverUrl.value.trim() || 'http://localhost:3000',
  };
}

function applySettingsToForm(settings) {
  els.myLanguage.value = settings.myLanguage || settings.targetLanguage || 'en';
  els.translateMyMic.checked = settings.translateMyMic !== false;
  els.showOriginal.checked = Boolean(settings.showOriginal);
  els.aiVoiceEnabled.checked = Boolean(settings.aiVoiceEnabled);
  els.serverUrl.value = settings.serverUrl || 'http://localhost:3000';
}

async function checkMicPermissionState() {
  if (!navigator.permissions?.query) return 'unknown';
  try {
    const status = await navigator.permissions.query({ name: 'microphone' });
    if (status.state === 'granted') {
      els.micGrantBtn.textContent = 'Mic Ready';
    } else if (status.state === 'denied') {
      els.micGrantBtn.textContent = 'Mic Blocked';
    } else {
      els.micGrantBtn.textContent = 'Allow Mic';
    }
    return status.state;
  } catch {
    return 'unknown';
  }
}

async function checkServerHealth(serverUrl) {
  const cleanUrl = (serverUrl || 'http://localhost:3000').replace(/\/+$/, '');
  try {
    const res = await fetch(`${cleanUrl}/api/health`);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (data.groqConfigured) {
      els.serverBadge.className = 'badge ok';
      els.serverBadge.textContent = 'Groq Ready';
    } else {
      els.serverBadge.className = 'badge err';
      els.serverBadge.textContent = 'Key Missing';
    }
    return true;
  } catch {
    els.serverBadge.className = 'badge err';
    els.serverBadge.textContent = 'Server Offline';
    return false;
  }
}

async function saveAndSyncSettings() {
  const settings = readSettingsFromForm();
  await chrome.storage.local.set({ translatorSettings: settings });
  chrome.runtime.sendMessage({ type: 'UPDATE_OVERLAY_SETTINGS', settings }).catch(() => {});
  return settings;
}

function updateButtons(isCapturing, statusText) {
  els.startBtn.disabled = isCapturing;
  els.stopBtn.disabled = !isCapturing;
  els.startBtn.textContent = isCapturing
    ? `Translating (${statusText || 'active'})`
    : 'Start Translating This Tab';
}

async function init() {
  const stored = await chrome.storage.local.get(['translatorSettings']);
  const settings = { ...DEFAULT_SETTINGS, ...(stored.translatorSettings || {}) };
  applySettingsToForm(settings);

  await Promise.all([
    checkServerHealth(settings.serverUrl),
    checkMicPermissionState(),
  ]);

  const bgState = await chrome.runtime.sendMessage({ type: 'GET_STATE' }).catch(() => null);
  if (bgState) {
    updateButtons(Boolean(bgState.isCapturing), bgState.status);
    if (bgState.lastError) {
      showMsg(bgState.lastError, true);
    }
  }
}

for (const input of [
  els.myLanguage,
  els.translateMyMic,
  els.showOriginal,
  els.aiVoiceEnabled,
]) {
  input.addEventListener('change', () => {
    void saveAndSyncSettings();
  });
}

els.serverUrl.addEventListener('change', async () => {
  const settings = await saveAndSyncSettings();
  await checkServerHealth(settings.serverUrl);
});

els.micGrantBtn.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  chrome.tabs.create({ url: chrome.runtime.getURL('mic-permission.html') });
});

els.startBtn.addEventListener('click', async () => {
  showMsg('');
  const settings = await saveAndSyncSettings();
  const healthy = await checkServerHealth(settings.serverUrl);
  if (!healthy) {
    showMsg(
      'Cannot reach Translator server at ' +
        settings.serverUrl +
        '. Make sure npm run dev is running on port 3000.',
      true,
    );
    return;
  }

  if (settings.translateMyMic) {
    const micState = await checkMicPermissionState();
    if (micState !== 'granted') {
      chrome.tabs.create({ url: chrome.runtime.getURL('mic-permission.html') });
      showMsg(
        'Please allow microphone access in the opened tab, then click Start Translating again.',
        true,
      );
      return;
    }
  }

  try {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab?.id) {
      showMsg('No active browser tab found.', true);
      return;
    }

    if (
      activeTab.url &&
      (activeTab.url.startsWith('chrome://') || activeTab.url.startsWith('chrome-extension://'))
    ) {
      showMsg('Open a Google Meet tab first, then click Start.', true);
      return;
    }

    const streamId = await new Promise((resolve, reject) => {
      chrome.tabCapture.getMediaStreamId({ targetTabId: activeTab.id }, (id) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(id);
      });
    });

    const response = await chrome.runtime.sendMessage({
      type: 'START_CAPTURE',
      tabId: activeTab.id,
      tabUrl: activeTab.url || '',
      streamId,
      settings,
    });

    if (response?.ok) {
      updateButtons(true, 'listening');
      showMsg('Live captions active on your Google Meet tab.');
    } else {
      showMsg(response?.error || 'Failed to start tab translation.', true);
    }
  } catch (err) {
    showMsg(err instanceof Error ? err.message : 'Failed to capture tab audio.', true);
  }
});

els.stopBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'STOP_CAPTURE' });
  updateButtons(false);
  showMsg('Translation stopped.');
});

els.clearBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'CLEAR_SUBTITLES' });
});

void init();
