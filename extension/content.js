(() => {
  if (window.__translatorOverlayLoaded) return;
  window.__translatorOverlayLoaded = true;

  const HOST_ID = 'translator-meet-overlay-root';
  const CAPTION_COOLDOWN_MS = 12_000;
  let showOriginal = false;
  let aiVoiceEnabled = false;
  let minimized = false;
  let latestMicEntry = null;
  let latestRemoteEntry = null;
  let micCooldownTimer = null;
  let remoteCooldownTimer = null;
  let spokenIds = new Set();
  let ttsQueue = [];
  let ttsSpeaking = false;
  let meetMicMuted = null;

  let hostEl = null;
  let shadow = null;
  let micBoxEl = null;
  let remoteBoxEl = null;
  let micStatusBadgeEl = null;
  let tabStatusBadgeEl = null;
  let errorBannerEl = null;
  let bodyEl = null;
  let toggleOrigBtn = null;
  let toggleVoiceBtn = null;
  let minBtn = null;

  function getMeetRoomId() {
    if (!window.location.hostname.endsWith('meet.google.com')) return '';
    const code = window.location.pathname.replace(/^\/+|\/+$/g, '').split('/')[0] || '';
    if (!code || code === 'landing' || code === 'new') return '';
    return `gmeet-${code.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  }

  function isElementVisible(el) {
    if (!el) return false;
    return el.offsetParent !== null || el.getClientRects().length > 0;
  }

  function detectMeetMicMuted() {
    if (!window.location.hostname.endsWith('meet.google.com')) return false;

    const candidates = Array.from(document.querySelectorAll('button, [role="button"]'));
    const micButtons = candidates.filter((el) => {
      const label = (
        el.getAttribute('aria-label') ||
        el.getAttribute('data-tooltip') ||
        el.getAttribute('title') ||
        ''
      ).toLowerCase();
      const jsname = (el.getAttribute('jsname') || '').toLowerCase();
      if (jsname === 'hw0c9') return true;
      if (!label) return false;
      if (
        label.includes('camera') ||
        label.includes('video') ||
        label.includes('caption') ||
        label.includes('audio settings') ||
        label.includes('more options') ||
        label.includes('option') ||
        label.includes('choose') ||
        label.includes('select')
      ) {
        return false;
      }
      return (
        label.includes('microphone') ||
        label.includes('माइक्रोफ़ोन') ||
        /\bmic\b/.test(label)
      );
    });

    const targetBtn =
      micButtons.find((el) => isElementVisible(el) && el.hasAttribute('data-is-muted')) ||
      micButtons.find((el) => isElementVisible(el)) ||
      micButtons[0];

    if (!targetBtn) return null;

    const mutedAttr = targetBtn.getAttribute('data-is-muted');
    if (mutedAttr === 'true') return true;
    if (mutedAttr === 'false') return false;

    const ariaPressed = targetBtn.getAttribute('aria-pressed');
    const textLabel = (
      targetBtn.getAttribute('aria-label') ||
      targetBtn.getAttribute('data-tooltip') ||
      ''
    ).toLowerCase();

    if (/turn on|unmute|enable|चालू/.test(textLabel)) return true;
    if (/turn off|mute|disable|बंद/.test(textLabel)) return false;
    if (ariaPressed === 'true') return true;
    if (ariaPressed === 'false') return false;
    return null;
  }

  function syncMeetMicState(forceEmit = false) {
    const detected = detectMeetMicMuted();
    if (detected === null) return;
    if (!forceEmit && detected === meetMicMuted) return;
    meetMicMuted = detected;

    try {
      chrome.runtime
        .sendMessage({
          type: 'MEET_MIC_MUTE_STATE',
          muted: meetMicMuted,
          meetRoomId: getMeetRoomId(),
        })
        .catch(() => {});
    } catch {
      // Ignore if extension context invalidated
    }

    if (micStatusBadgeEl) {
      if (meetMicMuted) {
        micStatusBadgeEl.className = 'pill warn';
        micStatusBadgeEl.textContent = 'Muted in Meet';
      } else if (micStatusBadgeEl.textContent === 'Muted in Meet') {
        micStatusBadgeEl.className = 'pill';
        micStatusBadgeEl.textContent = 'Listening';
      }
    }
  }

  if (window.location.hostname.endsWith('meet.google.com')) {
    let observerDebounce = null;
    const observer = new MutationObserver(() => {
      if (observerDebounce) return;
      observerDebounce = setTimeout(() => {
        observerDebounce = null;
        syncMeetMicState(false);
      }, 80);
    });
    const startObserving = () => {
      if (!document.body) return;
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['data-is-muted', 'aria-label', 'data-tooltip', 'aria-pressed'],
      });
      syncMeetMicState(true);
    };
    if (document.body) startObserving();
    else window.addEventListener('DOMContentLoaded', startObserving, { once: true });
    setInterval(() => syncMeetMicState(false), 400);
  }

  function pickVoice(langCode) {
    if (!('speechSynthesis' in window)) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    const prefixes = langCode === 'hi' ? ['hi-in', 'hi'] : ['en-in', 'en-us', 'en-gb', 'en'];
    for (const p of prefixes) {
      const preferred = voices.find(
        (v) =>
          v.lang.toLowerCase().startsWith(p) &&
          (v.name.includes('Google') || v.name.includes('Lekha') || v.name.includes('Samantha')),
      );
      if (preferred) return preferred;
      const any = voices.find((v) => v.lang.toLowerCase().startsWith(p));
      if (any) return any;
    }
    return null;
  }

  function pumpTts() {
    if (!aiVoiceEnabled || !('speechSynthesis' in window)) {
      ttsSpeaking = false;
      return;
    }
    const next = ttsQueue.shift();
    if (!next) {
      ttsSpeaking = false;
      return;
    }
    ttsSpeaking = true;
    const u = new SpeechSynthesisUtterance(next.text);
    u.lang = next.lang === 'hi' ? 'hi-IN' : 'en-US';
    u.rate = 1.05;
    const voice = pickVoice(next.lang);
    if (voice) u.voice = voice;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      pumpTts();
    };
    const timer = setTimeout(finish, Math.max(4000, next.text.length * 140));
    u.onend = finish;
    u.onerror = finish;
    try {
      window.speechSynthesis.speak(u);
    } catch {
      finish();
    }
  }

  function speakTranslated(id, text, lang) {
    if (!aiVoiceEnabled || !text || spokenIds.has(id)) return;
    spokenIds.add(id);
    if (ttsQueue.length >= 3) ttsQueue.shift();
    ttsQueue.push({ text, lang });
    if (!ttsSpeaking) pumpTts();
  }

  function ensureOverlay() {
    if (hostEl && document.body.contains(hostEl)) return;

    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
    hostEl.style.cssText =
      'position:fixed;bottom:84px;right:24px;z-index:2147483647;width:480px;max-width:calc(100vw - 32px);font-family:-apple-system,BlinkMacSystemFont,"Noto Sans Devanagari","Kohinoor Devanagari",sans-serif;';

    shadow = hostEl.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        .panel {
          background: rgba(255, 255, 255, 0.97);
          backdrop-filter: blur(12px);
          border: 1px solid #cbd5e1;
          border-radius: 18px;
          box-shadow: 0 18px 44px rgba(15, 23, 42, 0.18);
          color: #0f172a;
          overflow: hidden;
          font-family: -apple-system, BlinkMacSystemFont, "Noto Sans Devanagari", "Kohinoor Devanagari", "Segoe UI", sans-serif;
        }
        .header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 9px 12px;
          background: #f8f9fa;
          border-bottom: 1px solid #e2e8f0;
          cursor: grab;
          user-select: none;
        }
        .header:active { cursor: grabbing; }
        .title-group {
          display: flex;
          align-items: center;
          gap: 7px;
          font-size: 12px;
          font-weight: 700;
          color: #1e293b;
        }
        .logo-dot {
          width: 10px;
          height: 10px;
          border-radius: 999px;
          background: #1a73e8;
        }
        .controls {
          display: flex;
          align-items: center;
          gap: 4px;
        }
        button {
          border: 1px solid #cbd5e1;
          background: #ffffff;
          color: #334155;
          border-radius: 999px;
          padding: 3px 9px;
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
        }
        button:hover { background: #f1f5f9; color: #0f172a; }
        button.stop {
          border-color: #fecdd3;
          background: #fff1f2;
          color: #be123c;
        }
        .body {
          display: flex;
          flex-direction: column;
          gap: 8px;
          padding: 10px 12px 12px;
          background: #f8f9fa;
        }
        .body.hidden { display: none; }
        .error-banner {
          display: none;
          padding: 7px 10px;
          background: #fff1f2;
          border: 1px solid #fecdd3;
          border-radius: 10px;
          color: #be123c;
          font-size: 11px;
        }
        .error-banner.show { display: block; }
        .box {
          background: #ffffff;
          border: 1px solid #e2e8f0;
          border-radius: 12px;
          padding: 9px 11px;
        }
        .box.mic { border-color: #bfdbfe; }
        .box.remote { border-color: #a7f3d0; }
        .box-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          font-size: 11px;
          font-weight: 700;
          margin-bottom: 5px;
        }
        .box.mic .box-head { color: #1a73e8; }
        .box.remote .box-head { color: #047857; }
        .pill {
          font-size: 10px;
          font-weight: 600;
          padding: 2px 7px;
          border-radius: 999px;
          background: #f1f5f9;
          color: #475569;
        }
        .pill.speech {
          background: #dcfce7;
          color: #15803d;
        }
        .pill.warn {
          background: #fff1f2;
          color: #be123c;
        }
        .empty {
          font-size: 12px;
          color: #64748b;
          padding: 2px 0;
        }
        .orig {
          font-size: 11px;
          color: #64748b;
          margin-bottom: 3px;
          line-height: 1.4;
        }
        .orig.hidden { display: none; }
        .trans {
          font-size: 14px;
          font-weight: 600;
          color: #0f172a;
          line-height: 1.45;
        }
        .trans.streaming { color: #334155; }
        .meta-line {
          margin-top: 3px;
          font-size: 10px;
          color: #94a3b8;
          display: flex;
          justify-content: space-between;
        }
      </style>
      <div class="panel">
        <div class="header" id="dragHandle">
          <div class="title-group">
            <span class="logo-dot"></span>
            <span>Translator Captions</span>
          </div>
          <div class="controls">
            <button id="toggleVoiceBtn" type="button" title="Toggle AI Voice playback">Voice: Off</button>
            <button id="toggleOrigBtn" type="button" title="Toggle source text">Orig: Off</button>
            <button id="clearBtn" type="button">Clear</button>
            <button id="minBtn" type="button">_</button>
            <button id="stopBtn" class="stop" type="button">Stop</button>
          </div>
        </div>
        <div class="body" id="bodyEl">
          <div class="error-banner" id="errorBanner"></div>

          <!-- Box 1: You -->
          <div class="box mic">
            <div class="box-head">
              <span>You</span>
              <span class="pill" id="micStatusBadge">Listening</span>
            </div>
            <div id="micBoxEl">
              <div class="empty">What you say appears here.</div>
            </div>
          </div>

          <!-- Box 2: Others -->
          <div class="box remote">
            <div class="box-head">
              <span>Others</span>
              <span class="pill" id="tabStatusBadge">Listening</span>
            </div>
            <div id="remoteBoxEl">
              <div class="empty">What others say appears here in your language.</div>
            </div>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(hostEl);

    micBoxEl = shadow.getElementById('micBoxEl');
    remoteBoxEl = shadow.getElementById('remoteBoxEl');
    micStatusBadgeEl = shadow.getElementById('micStatusBadge');
    tabStatusBadgeEl = shadow.getElementById('tabStatusBadge');
    errorBannerEl = shadow.getElementById('errorBanner');
    bodyEl = shadow.getElementById('bodyEl');
    toggleOrigBtn = shadow.getElementById('toggleOrigBtn');
    toggleVoiceBtn = shadow.getElementById('toggleVoiceBtn');
    minBtn = shadow.getElementById('minBtn');

    const dragHandle = shadow.getElementById('dragHandle');
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;

    dragHandle.addEventListener('pointerdown', (e) => {
      if (e.target.tagName === 'BUTTON') return;
      dragging = true;
      const rect = hostEl.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      startLeft = rect.left;
      startTop = rect.top;
      hostEl.style.right = 'auto';
      hostEl.style.bottom = 'auto';
      hostEl.style.left = `${startLeft}px`;
      hostEl.style.top = `${startTop}px`;
      dragHandle.setPointerCapture(e.pointerId);
    });

    dragHandle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const maxX = Math.max(8, window.innerWidth - hostEl.offsetWidth - 8);
      const maxY = Math.max(8, window.innerHeight - hostEl.offsetHeight - 8);
      const nextX = Math.min(maxX, Math.max(8, startLeft + dx));
      const nextY = Math.min(maxY, Math.max(8, startTop + dy));
      hostEl.style.left = `${nextX}px`;
      hostEl.style.top = `${nextY}px`;
    });

    dragHandle.addEventListener('pointerup', (e) => {
      if (!dragging) return;
      dragging = false;
      dragHandle.releasePointerCapture(e.pointerId);
    });

    toggleVoiceBtn.addEventListener('click', () => {
      aiVoiceEnabled = !aiVoiceEnabled;
      toggleVoiceBtn.textContent = aiVoiceEnabled ? 'Voice: On' : 'Voice: Off';
      if (!aiVoiceEnabled && 'speechSynthesis' in window) {
        ttsQueue = [];
        ttsSpeaking = false;
        window.speechSynthesis.cancel();
      }
    });

    toggleOrigBtn.addEventListener('click', () => {
      showOriginal = !showOriginal;
      toggleOrigBtn.textContent = showOriginal ? 'Orig: On' : 'Orig: Off';
      renderBoxes();
    });

    shadow.getElementById('clearBtn').addEventListener('click', () => {
      latestMicEntry = null;
      latestRemoteEntry = null;
      renderBoxes();
    });

    minBtn.addEventListener('click', () => {
      minimized = !minimized;
      bodyEl.className = minimized ? 'body hidden' : 'body';
      minBtn.textContent = minimized ? '+' : '_';
    });

    shadow.getElementById('stopBtn').addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'STOP_CAPTURE' }).catch(() => {});
      if (hostEl) {
        hostEl.remove();
        hostEl = null;
      }
    });
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str || '';
    return div.innerHTML;
  }

  function renderBoxContent(entry, emptyText, isLocal) {
    if (!entry) {
      return `<div class="empty">${escapeHtml(emptyText)}</div>`;
    }
    const statusLabel =
      entry.status === 'final' && entry.latencyMs
        ? `${(entry.latencyMs / 1000).toFixed(1)}s`
        : entry.status === 'streaming'
          ? 'Streaming…'
          : entry.status === 'translating' || entry.status === 'transcribing'
            ? 'Listening…'
            : entry.status === 'error'
              ? 'Error'
              : '';

    const primaryText = isLocal
      ? entry.originalText || entry.translatedText
      : entry.translatedText || entry.originalText;

    const shouldShowOrig =
      showOriginal &&
      !isLocal &&
      Boolean(entry.originalText) &&
      entry.originalText !== entry.translatedText;

    const transHtml =
      entry.status === 'error'
        ? `<div class="trans">${escapeHtml(entry.originalText || entry.errorMessage || '')}</div>`
        : `<div class="trans ${entry.status === 'streaming' ? 'streaming' : ''}">${escapeHtml(
            primaryText || 'Listening…',
          )}</div>`;

    return `
      ${
        shouldShowOrig
          ? `<div class="orig">${escapeHtml(entry.originalText)}</div>`
          : ''
      }
      ${transHtml}
      ${statusLabel ? `<div class="meta-line"><span></span><span>${escapeHtml(statusLabel)}</span></div>` : ''}
    `;
  }

  function renderBoxes() {
    if (micBoxEl) {
      micBoxEl.innerHTML = renderBoxContent(
        latestMicEntry,
        'What you say appears here.',
        true,
      );
    }
    if (remoteBoxEl) {
      remoteBoxEl.innerHTML = renderBoxContent(
        latestRemoteEntry,
        'What others say appears here in your language.',
        false,
      );
    }
  }

  function updateLaneStatus(lane, status, level) {
    ensureOverlay();
    const target = lane === 'mic' ? micStatusBadgeEl : tabStatusBadgeEl;
    if (!target) return;
    if (lane === 'mic' && (status === 'muted' || meetMicMuted === true)) {
      target.className = 'pill warn';
      target.textContent = 'Muted in Meet';
      return;
    }
    if (status === 'speech') {
      target.className = 'pill speech';
      target.textContent = `Speaking ${typeof level === 'number' ? `(${level}%)` : ''}`;
    } else if (status === 'unavailable') {
      target.className = 'pill warn';
      target.textContent = 'Allow Mic in Popup';
    } else if (status === 'idle') {
      target.className = 'pill';
      target.textContent = 'Stopped';
    } else {
      target.className = 'pill';
      target.textContent = `Listening ${typeof level === 'number' && level > 0 ? `(${level}%)` : ''}`;
    }
  }

  function scheduleLaneCooldownClear(lane) {
    if (lane === 'mic') {
      if (micCooldownTimer) clearTimeout(micCooldownTimer);
      micCooldownTimer = setTimeout(() => {
        latestMicEntry = null;
        renderBoxes();
      }, CAPTION_COOLDOWN_MS);
      return;
    }
    if (remoteCooldownTimer) clearTimeout(remoteCooldownTimer);
    remoteCooldownTimer = setTimeout(() => {
      latestRemoteEntry = null;
      renderBoxes();
    }, CAPTION_COOLDOWN_MS);
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === 'GET_MEET_STATE') {
      const detected = detectMeetMicMuted();
      if (detected !== null) meetMicMuted = detected;
      sendResponse({
        muted: detected === true,
        meetRoomId: getMeetRoomId(),
      });
      return false;
    }

    if (message.type === 'OVERLAY_SHOW') {
      ensureOverlay();
      if (typeof message.initialMeetMuted === 'boolean') {
        meetMicMuted = message.initialMeetMuted;
      } else {
        syncMeetMicState(true);
      }
      if (message.settings) {
        if (typeof message.settings.showOriginal === 'boolean') {
          showOriginal = message.settings.showOriginal;
          if (toggleOrigBtn) {
            toggleOrigBtn.textContent = showOriginal ? 'Orig: On' : 'Orig: Off';
          }
        }
        if (typeof message.settings.aiVoiceEnabled === 'boolean') {
          aiVoiceEnabled = message.settings.aiVoiceEnabled;
          if (toggleVoiceBtn) {
            toggleVoiceBtn.textContent = aiVoiceEnabled ? 'Voice: On' : 'Voice: Off';
          }
        }
      }
      if (errorBannerEl) {
        errorBannerEl.className = 'error-banner';
        errorBannerEl.textContent = '';
      }
      updateLaneStatus('tab', 'listening', 0);
      updateLaneStatus(
        'mic',
        meetMicMuted === true
          ? 'muted'
          : message.settings?.translateMyMic
            ? 'listening'
            : 'idle',
        0,
      );
      renderBoxes();
      return;
    }

    if (message.type === 'OVERLAY_SETTINGS' && message.settings) {
      if (typeof message.settings.showOriginal === 'boolean') {
        showOriginal = message.settings.showOriginal;
        if (toggleOrigBtn) {
          toggleOrigBtn.textContent = showOriginal ? 'Orig: On' : 'Orig: Off';
        }
        renderBoxes();
      }
      if (typeof message.settings.aiVoiceEnabled === 'boolean') {
        aiVoiceEnabled = message.settings.aiVoiceEnabled;
        if (toggleVoiceBtn) {
          toggleVoiceBtn.textContent = aiVoiceEnabled ? 'Voice: On' : 'Voice: Off';
        }
        if (!aiVoiceEnabled && 'speechSynthesis' in window) {
          ttsQueue = [];
          ttsSpeaking = false;
          window.speechSynthesis.cancel();
        }
      }
      return;
    }

    if (message.type === 'OVERLAY_STATUS') {
      updateLaneStatus(message.lane || 'tab', message.status, message.level);
      return;
    }

    if (message.type === 'OVERLAY_ERROR') {
      ensureOverlay();
      if (errorBannerEl) {
        errorBannerEl.className = 'error-banner show';
        errorBannerEl.textContent = message.error || 'Capture error';
      }
      return;
    }

    if (message.type === 'OVERLAY_CLEAR') {
      if (micCooldownTimer) clearTimeout(micCooldownTimer);
      if (remoteCooldownTimer) clearTimeout(remoteCooldownTimer);
      latestMicEntry = null;
      latestRemoteEntry = null;
      renderBoxes();
      return;
    }

    if (message.type === 'OVERLAY_SUBTITLE' && message.entry) {
      ensureOverlay();
      if (errorBannerEl) {
        errorBannerEl.className = 'error-banner';
      }
      const entry = message.entry;
      if (entry.speakerId === 'meet-local-mic') {
        if (meetMicMuted === true) return;
        latestMicEntry = entry;
        if (entry.status === 'final') {
          scheduleLaneCooldownClear('mic');
        } else if (micCooldownTimer) {
          clearTimeout(micCooldownTimer);
        }
      } else {
        latestRemoteEntry = entry;
        if (entry.status === 'final') {
          scheduleLaneCooldownClear('tab');
        } else if (remoteCooldownTimer) {
          clearTimeout(remoteCooldownTimer);
        }
      }
      renderBoxes();
      if (entry.status === 'final' && entry.speakerId !== 'meet-local-mic') {
        speakTranslated(entry.id, entry.translatedText, entry.targetLanguage || 'en');
      }
    }
  });
})();
