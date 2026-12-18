(() => {
  const DEFAULT_SERVER_URL = 'http://localhost:3000';
  const SAMPLE_RATE = 16000;
  const CHUNK_DURATION_MS = 4000;
  const OVERLAP_MS = 350;
  const PAUSE_FLUSH_MS = 900;
  const HANGOVER_MS = 500;
  const MIN_SPEECH_MS = 600;
  const DEFAULT_RMS_THRESHOLD = 0.018;

  const HALLUCINATION_PHRASES = new Set([
    'thank you',
    'thank you.',
    'thanks for watching',
    'thanks for watching.',
    'thank you for watching',
    'thank you for watching.',
    'subtitles by the amara.org community',
    'you',
    'bye',
    'bye.',
    'um',
    'um.',
    'uh',
    'uh.',
    'hmm',
    'hmm.',
    'ah',
    '...',
    '.',
  ]);

  let activeMeetingId = '';
  let activeTabId = null;
  let activeSettings = null;
  let activePipelines = [];
  let rollingContext = [];
  let reconcilerState = new Map();
  let pendingFragments = new Map();
  let queues = new Map();
  let isStopping = false;
  let sttCooldownUntil = 0;
  let isMeetMicMuted = false;
  let activeMicStream = null;
  let micResetFn = null;
  let extParticipantId = '';
  let roomHeartbeatTimer = null;

  function detectScriptLanguage(detectedSource, text) {
    if (/[\u0900-\u097F]/.test(text || '')) return 'hi';
    const norm = (detectedSource || 'auto').toLowerCase();
    if (norm === 'ur' || norm === 'urdu') return 'hi';
    if (norm === 'english' || norm.startsWith('en-')) return 'en';
    if (norm === 'hindi' || norm.startsWith('hi-')) return 'hi';
    return norm;
  }

  function postRoomAction(payload) {
    if (!activeMeetingId || !activeSettings?.serverUrl) return;
    const serverUrl = activeSettings.serverUrl.replace(/\/+$/, '');
    fetch(`${serverUrl}/api/rooms/${encodeURIComponent(activeMeetingId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  }

  function computeRms(samples) {
    if (!samples.length) return 0;
    let sum = 0;
    for (let i = 0; i < samples.length; i += 1) {
      sum += samples[i] * samples[i];
    }
    return Math.sqrt(sum / samples.length);
  }

  function resampleTo16k(samples, sourceRate) {
    if (!samples.length || sourceRate === SAMPLE_RATE) return samples;
    const ratio = sourceRate / SAMPLE_RATE;
    const outLen = Math.max(1, Math.round(samples.length / ratio));
    const out = new Float32Array(outLen);
    if (ratio > 1) {
      for (let i = 0; i < outLen; i += 1) {
        const start = Math.floor(i * ratio);
        const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
        if (end <= start) {
          out[i] = samples[Math.min(start, samples.length - 1)];
          continue;
        }
        let sum = 0;
        for (let j = start; j < end; j += 1) sum += samples[j];
        out[i] = sum / (end - start);
      }
    } else {
      for (let i = 0; i < outLen; i += 1) {
        const idx = i * ratio;
        const i0 = Math.floor(idx);
        const i1 = Math.min(samples.length - 1, i0 + 1);
        const frac = idx - i0;
        out[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
      }
    }
    return out;
  }

  function encodeWavPcm16(samples, sampleRate = SAMPLE_RATE) {
    const dataBytes = samples.length * 2;
    const buffer = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buffer);
    const writeStr = (off, str) => {
      for (let i = 0; i < str.length; i += 1) view.setUint8(off + i, str.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeStr(8, 'WAVEfmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataBytes, true);

    let offset = 44;
    for (let i = 0; i < samples.length; i += 1) {
      const clamped = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      offset += 2;
    }
    return new Blob([buffer], { type: 'audio/wav' });
  }

  function isLikelyNoise(text) {
    const trimmed = (text || '').trim();
    if (!trimmed || trimmed.length <= 1) return true;
    if (HALLUCINATION_PHRASES.has(trimmed.toLowerCase())) return true;
    if (/^[\p{P}\p{S}\s]+$/u.test(trimmed)) return true;
    return false;
  }

  function normalizeToken(tok) {
    return tok
      .toLowerCase()
      .replace(/^[^\p{L}\p{N}\p{M}]+|[^\p{L}\p{N}\p{M}]+$/gu, '');
  }

  function reconcileTranscript(speakerId, sequence, rawText, now) {
    const text = (rawText || '').trim().replace(/\s+/g, ' ');
    if (!text) return { accepted: false, text: '' };

    const history = reconcilerState.get(speakerId) || {
      lastSequence: -1,
      recent: [],
    };
    if (sequence > 0 && sequence <= history.lastSequence) {
      return { accepted: false, text: '' };
    }

    history.recent = history.recent.filter((item) => now - item.ts <= 12000);
    const rawTokens = text.split(/\s+/).filter(Boolean);
    const normTokens = rawTokens.map(normalizeToken);
    const joinedNorm = normTokens.filter(Boolean).join(' ');
    if (!joinedNorm) return { accepted: false, text: '' };

    for (const prev of history.recent) {
      const prevJoined = prev.norm.filter(Boolean).join(' ');
      if (
        prevJoined === joinedNorm ||
        (joinedNorm.length >= 6 && prevJoined.endsWith(joinedNorm))
      ) {
        history.lastSequence = Math.max(history.lastSequence, sequence);
        reconcilerState.set(speakerId, history);
        return { accepted: false, text: '' };
      }
    }

    let overlap = 0;
    const last = history.recent[history.recent.length - 1];
    if (last && last.norm.length > 0) {
      const maxCheck = Math.min(8, last.norm.length, normTokens.length);
      for (let k = maxCheck; k >= 1; k -= 1) {
        let match = true;
        for (let i = 0; i < k; i += 1) {
          const a = last.norm[last.norm.length - k + i];
          const b = normTokens[i];
          if (!a || !b || a !== b) {
            match = false;
            break;
          }
        }
        if (match) {
          overlap = k;
          break;
        }
      }
    }

    const reconciledText = rawTokens.slice(overlap).join(' ').trim();
    history.lastSequence = Math.max(history.lastSequence, sequence);
    if (!reconciledText) {
      reconcilerState.set(speakerId, history);
      return { accepted: false, text: '' };
    }

    history.recent.push({ norm: normTokens, ts: now });
    if (history.recent.length > 6) history.recent = history.recent.slice(-6);
    reconcilerState.set(speakerId, history);

    return { accepted: true, text: reconciledText };
  }

  function enqueueLane(laneKey, taskFn) {
    let lane = queues.get(laneKey);
    if (!lane) {
      lane = { pending: [], active: 0 };
      queues.set(laneKey, lane);
    }
    if (lane.pending.length >= 2) {
      lane.pending.shift();
    }
    return new Promise((resolve, reject) => {
      lane.pending.push({ taskFn, resolve, reject });
      pumpLane(laneKey);
    });
  }

  function pumpLane(laneKey) {
    const lane = queues.get(laneKey);
    if (!lane) return;
    while (lane.active < 1 && lane.pending.length > 0) {
      const item = lane.pending.shift();
      lane.active += 1;
      item
        .taskFn()
        .then(item.resolve, item.reject)
        .finally(() => {
          lane.active -= 1;
          pumpLane(laneKey);
        });
    }
  }

  function sendToBackground(message) {
    try {
      chrome.runtime.sendMessage(message).catch(() => {});
    } catch {
      // Ignore if service worker is waking up
    }
  }

  async function runTranslation({
    subtitleId,
    speakerId,
    speakerName,
    text,
    detectedSource,
    targetLanguage,
    captureTimestamp,
    chunkCompletedTimestamp,
    sttStart,
    sttDone,
  }) {
    if (isStopping || !activeSettings) return;
    if (detectedSource && targetLanguage && detectedSource === targetLanguage) {
      sendToBackground({
        type: 'SUBTITLE_UPDATE',
        tabId: activeTabId,
        entry: {
          id: subtitleId,
          speakerId,
          speakerName,
          originalText: text,
          translatedText: text,
          sourceLanguage: detectedSource,
          targetLanguage,
          status: 'final',
          latencyMs: Date.now() - captureTimestamp,
          sttMs: sttDone - sttStart,
          transMs: 0,
          createdAt: sttDone,
          chunkCompletedTimestamp,
        },
      });
      return;
    }
    const serverUrl = (activeSettings.serverUrl || DEFAULT_SERVER_URL).replace(/\/+$/, '');

    sendToBackground({
      type: 'SUBTITLE_UPDATE',
      tabId: activeTabId,
      entry: {
        id: subtitleId,
        speakerId,
        speakerName,
        originalText: text,
        translatedText: '',
        sourceLanguage: detectedSource,
        targetLanguage,
        status: 'translating',
        createdAt: sttDone,
      },
    });

    try {
      const translateStart = Date.now();
      const result = await enqueueLane(`trans:${speakerId}`, async () => {
        const res = await fetch(`${serverUrl}/api/translate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            transcript: text,
            sourceLanguage: detectedSource,
            targetLanguage,
            meetingId: activeMeetingId,
            speakerId,
            speakerName,
            sequence: 1,
            context: rollingContext.slice(-6),
            stream: true,
          }),
        });

        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson.error || `Translation HTTP ${res.status}`);
        }

        const ct = res.headers.get('content-type') || '';
        if (!ct.includes('text/event-stream') || !res.body) {
          return res.json();
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let finalResult = null;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() || '';

          for (const block of blocks) {
            let ev = 'message';
            let dataLine = '';
            for (const line of block.split('\n')) {
              if (line.startsWith('event:')) ev = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
            }
            if (!dataLine) continue;
            const parsed = JSON.parse(dataLine);
            if (ev === 'delta' && parsed.accumulated) {
              sendToBackground({
                type: 'SUBTITLE_UPDATE',
                tabId: activeTabId,
                entry: {
                  id: subtitleId,
                  speakerId,
                  speakerName,
                  originalText: text,
                  translatedText: parsed.accumulated,
                  sourceLanguage: detectedSource,
                  targetLanguage,
                  status: 'streaming',
                  createdAt: sttDone,
                },
              });
            } else if (ev === 'done') {
              finalResult = parsed;
            } else if (ev === 'error') {
              throw new Error(parsed.error || 'Translation stream error');
            }
          }
        }

        if (!finalResult) {
          throw new Error('Translation stream closed early');
        }
        return finalResult;
      });

      if (isStopping) return;

      const totalE2eMs = Date.now() - captureTimestamp;
      const sttMs = sttDone - sttStart;
      const transMs = Date.now() - translateStart;

      if (result.translatedText) {
        rollingContext.push({
          speakerId,
          speakerName,
          sourceLanguage: result.sourceLanguage || detectedSource,
          targetLanguage,
          originalText: text,
          translatedText: result.translatedText,
          timestamp: Date.now(),
        });
        if (rollingContext.length > 6) rollingContext = rollingContext.slice(-6);
      }

      sendToBackground({
        type: 'SUBTITLE_UPDATE',
        tabId: activeTabId,
        entry: {
          id: subtitleId,
          speakerId,
          speakerName,
          originalText: text,
          translatedText: result.translatedText,
          sourceLanguage: result.sourceLanguage || detectedSource,
          targetLanguage,
          status: 'final',
          latencyMs: totalE2eMs,
          sttMs,
          transMs,
          createdAt: sttDone,
          chunkCompletedTimestamp,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Translation error';
      sendToBackground({
        type: 'SUBTITLE_UPDATE',
        tabId: activeTabId,
        entry: {
          id: subtitleId,
          speakerId,
          speakerName,
          originalText: text,
          translatedText: '',
          sourceLanguage: detectedSource,
          targetLanguage,
          status: 'error',
          errorMessage: msg,
          createdAt: Date.now(),
        },
      });
      sendToBackground({
        type: 'CAPTURE_ERROR',
        tabId: activeTabId,
        error: msg,
      });
    }
  }

  async function processChunk({
    blob,
    sequence,
    speakerId,
    speakerName,
    sourceLanguage,
    targetLanguage,
    captureTimestamp,
    chunkCompletedTimestamp,
  }) {
    if (isStopping || !activeSettings) return;
    const isLocalMic = speakerId === 'meet-local-mic';
    if (isLocalMic && isMeetMicMuted) return;
    if (Date.now() < sttCooldownUntil) return;

    const myComfortableLang = activeSettings.myLanguage || targetLanguage || 'en';
    const effectiveSource = isLocalMic ? myComfortableLang : sourceLanguage;
    const effectiveTarget = myComfortableLang;
    const serverUrl = (activeSettings.serverUrl || DEFAULT_SERVER_URL).replace(/\/+$/, '');
    const subtitleId = `${speakerId}:${sequence}`;
    const sttStart = Date.now();

    try {
      const sttData = await enqueueLane(`stt:${speakerId}`, async () => {
        if (isLocalMic && isMeetMicMuted) {
          throw new Error('MEET_MIC_MUTED');
        }
        if (Date.now() < sttCooldownUntil) {
          throw new Error('COOLDOWN_ACTIVE');
        }
        const form = new FormData();
        form.append('audio', blob, `meet-${sequence}.wav`);
        form.append('meetingId', activeMeetingId);
        form.append('speakerId', speakerId);
        form.append('language', effectiveSource);
        form.append('sequence', String(sequence));

        const res = await fetch(`${serverUrl}/api/transcribe`, {
          method: 'POST',
          body: form,
        });
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          if (res.status === 429) {
            const waitMs = Math.min(20000, Math.max(errJson.retryAfterMs || 0, 7000));
            sttCooldownUntil = Date.now() + waitMs;
          }
          throw new Error(errJson.error || `STT HTTP ${res.status}`);
        }
        return res.json();
      });

      if (isStopping) return;
      if (isLocalMic && isMeetMicMuted) return;
      if (sttData.isLikelyEmpty || isLikelyNoise(sttData.text)) {
        return;
      }

      const sttDone = Date.now();
      const reconciled = reconcileTranscript(speakerId, sequence, sttData.text, sttDone);
      if (!reconciled.accepted || !reconciled.text) {
        return;
      }

      const detectedSource = detectScriptLanguage(
        sttData.detectedLanguage || effectiveSource,
        reconciled.text,
      );

      // Local "You" box: show immediately in user's own language without extra translation calls or fragment lag
      if (isLocalMic) {
        sendToBackground({
          type: 'SUBTITLE_UPDATE',
          tabId: activeTabId,
          entry: {
            id: subtitleId,
            speakerId,
            speakerName,
            originalText: reconciled.text,
            translatedText: reconciled.text,
            sourceLanguage: detectedSource,
            targetLanguage: effectiveTarget,
            status: 'final',
            latencyMs: Date.now() - captureTimestamp,
            sttMs: sttDone - sttStart,
            transMs: 0,
            createdAt: sttDone,
            chunkCompletedTimestamp,
          },
        });
        return;
      }

      // Coalesce short incomplete clauses before translating remote speech
      const existing = pendingFragments.get(speakerId);
      let activeId = subtitleId;
      let combinedText = reconciled.text;
      let capAnchor = captureTimestamp;
      let sttAnchor = sttStart;

      if (existing) {
        clearTimeout(existing.timer);
        pendingFragments.delete(speakerId);
        activeId = existing.subtitleId;
        combinedText = `${existing.text} ${reconciled.text}`.replace(/\s+/g, ' ').trim();
        capAnchor = existing.captureTimestamp;
        sttAnchor = existing.sttStart;
      }

      const words = combinedText.split(/\s+/).filter(Boolean).length;
      const hasEndPunct = /[.!?।…]$/.test(combinedText);

      if (words < 4 && !hasEndPunct && !existing) {
        sendToBackground({
          type: 'SUBTITLE_UPDATE',
          tabId: activeTabId,
          entry: {
            id: activeId,
            speakerId,
            speakerName,
            originalText: combinedText,
            translatedText: '',
            sourceLanguage: detectedSource,
            targetLanguage: effectiveTarget,
            status: 'transcribing',
            createdAt: sttDone,
          },
        });

        const timer = setTimeout(() => {
          const buffered = pendingFragments.get(speakerId);
          if (!buffered) return;
          pendingFragments.delete(speakerId);
          void runTranslation(buffered);
        }, 1500);

        pendingFragments.set(speakerId, {
          subtitleId: activeId,
          speakerId,
          speakerName,
          text: combinedText,
          detectedSource,
          targetLanguage: effectiveTarget,
          captureTimestamp: capAnchor,
          chunkCompletedTimestamp,
          sttStart: sttAnchor,
          sttDone,
          timer,
        });
        return;
      }

      await runTranslation({
        subtitleId: activeId,
        speakerId,
        speakerName,
        text: combinedText,
        detectedSource,
        targetLanguage: effectiveTarget,
        captureTimestamp: capAnchor,
        chunkCompletedTimestamp,
        sttStart: sttAnchor,
        sttDone,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Pipeline error';
      if (msg === 'COOLDOWN_ACTIVE' || msg === 'MEET_MIC_MUTED') return;
      sendToBackground({
        type: 'CAPTURE_ERROR',
        tabId: activeTabId,
        error: msg,
      });
    }
  }

  async function startTrackPipeline({
    stream,
    lane,
    speakerId,
    speakerName,
    sourceLanguage,
    targetLanguage,
    playbackToDestination,
  }) {
    const audioCtx = new AudioContext({
      sampleRate: SAMPLE_RATE,
      latencyHint: 'interactive',
    });
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }

    const sourceNode = audioCtx.createMediaStreamSource(stream);
    if (playbackToDestination) {
      sourceNode.connect(audioCtx.destination);
    }

    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;

    let frames = [];
    let totalSamples = 0;
    let captureStartTs = null;
    let sequence = 0;
    let vadIsSpeech = false;
    let lastSpeechTs = 0;
    let speechInChunkMs = 0;
    let silenceAfterSpeechMs = 0;
    let lastUiStateEmit = 0;

    const rmsThreshold = activeSettings?.vadThreshold || DEFAULT_RMS_THRESHOLD;

    const resetBuffer = () => {
      frames = [];
      totalSamples = 0;
      captureStartTs = null;
      vadIsSpeech = false;
      lastSpeechTs = 0;
      speechInChunkMs = 0;
      silenceAfterSpeechMs = 0;
    };

    const emitChunk = (merged, now, keepOverlap) => {
      if (lane === 'mic' && isMeetMicMuted) {
        resetBuffer();
        return;
      }
      const wavBlob = encodeWavPcm16(merged, SAMPLE_RATE);
      const capTs = captureStartTs || now - Math.round((merged.length / SAMPLE_RATE) * 1000);
      sequence += 1;

      void processChunk({
        blob: wavBlob,
        sequence,
        speakerId,
        speakerName,
        sourceLanguage,
        targetLanguage,
        captureTimestamp: capTs,
        chunkCompletedTimestamp: now,
      });

      if (keepOverlap) {
        const overlapSamples = Math.min(
          merged.length,
          Math.round((OVERLAP_MS / 1000) * SAMPLE_RATE),
        );
        const tail = merged.slice(merged.length - overlapSamples);
        frames = [tail];
        totalSamples = tail.length;
        captureStartTs = now - OVERLAP_MS;
      } else {
        frames = [];
        totalSamples = 0;
        captureStartTs = null;
      }
      speechInChunkMs = 0;
      silenceAfterSpeechMs = 0;
    };

    const mergeFrames = () => {
      const merged = new Float32Array(totalSamples);
      let off = 0;
      for (const f of frames) {
        merged.set(f, off);
        off += f.length;
      }
      return merged;
    };

    const handleSamples = (rawSamples) => {
      if (isStopping) return;
      if (lane === 'mic' && isMeetMicMuted) return;
      const now = Date.now();
      const samples = resampleTo16k(rawSamples, audioCtx.sampleRate);
      const frameMs = (samples.length / SAMPLE_RATE) * 1000;
      const rms = computeRms(samples);

      if (rms >= rmsThreshold) {
        vadIsSpeech = true;
        lastSpeechTs = now;
        speechInChunkMs += frameMs;
        silenceAfterSpeechMs = 0;
      } else if (vadIsSpeech) {
        const elapsed = now - lastSpeechTs;
        if (elapsed <= HANGOVER_MS) {
          speechInChunkMs += frameMs;
          silenceAfterSpeechMs = elapsed;
        } else {
          vadIsSpeech = false;
          silenceAfterSpeechMs = elapsed;
        }
      } else if (speechInChunkMs > 0) {
        silenceAfterSpeechMs += frameMs;
      }

      if (now - lastUiStateEmit > 250) {
        lastUiStateEmit = now;
        sendToBackground({
          type: 'CAPTURE_STATUS',
          tabId: activeTabId,
          lane,
          status: vadIsSpeech ? 'speech' : 'listening',
          level: Math.min(100, Math.round(rms * 800)),
        });
      }

      if (captureStartTs === null) {
        captureStartTs = now - Math.round(frameMs);
      }
      frames.push(samples);
      totalSamples += samples.length;

      const accumulatedMs = (totalSamples / SAMPLE_RATE) * 1000;
      const hasEnoughSpeech = speechInChunkMs >= MIN_SPEECH_MS;

      if (
        hasEnoughSpeech &&
        !vadIsSpeech &&
        silenceAfterSpeechMs >= PAUSE_FLUSH_MS &&
        accumulatedMs >= MIN_SPEECH_MS + 250
      ) {
        emitChunk(mergeFrames(), now, false);
        return;
      }

      if (accumulatedMs >= CHUNK_DURATION_MS) {
        if (hasEnoughSpeech) {
          emitChunk(mergeFrames(), now, true);
        } else {
          const merged = mergeFrames();
          const preRoll = Math.min(
            merged.length,
            Math.round((OVERLAP_MS / 1000) * SAMPLE_RATE),
          );
          const tail = merged.slice(merged.length - preRoll);
          frames = [tail];
          totalSamples = tail.length;
          captureStartTs = now - OVERLAP_MS;
          speechInChunkMs = 0;
          silenceAfterSpeechMs = 0;
        }
      }
    };

    let workletNode = null;
    try {
      await audioCtx.audioWorklet.addModule(
        chrome.runtime.getURL('pcm-capture-processor.js'),
      );
      workletNode = new AudioWorkletNode(audioCtx, 'pcm-capture-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
      });
      workletNode.port.onmessage = (ev) => {
        handleSamples(new Float32Array(ev.data));
      };
      sourceNode.connect(workletNode);
      workletNode.connect(silentGain);
      silentGain.connect(audioCtx.destination);
    } catch {
      const scriptNode = audioCtx.createScriptProcessor(2048, 1, 1);
      scriptNode.onaudioprocess = (ev) => {
        handleSamples(new Float32Array(ev.inputBuffer.getChannelData(0)));
      };
      sourceNode.connect(scriptNode);
      scriptNode.connect(silentGain);
      silentGain.connect(audioCtx.destination);
    }

    return {
      resetBuffer,
      stop: async () => {
        if (workletNode) {
          workletNode.port.onmessage = null;
          workletNode.disconnect();
        }
        sourceNode.disconnect();
        silentGain.disconnect();
        stream.getTracks().forEach((t) => t.stop());
        await audioCtx.close().catch(() => {});
      },
    };
  }

  async function stopAll() {
    isStopping = true;
    if (roomHeartbeatTimer) {
      clearInterval(roomHeartbeatTimer);
      roomHeartbeatTimer = null;
    }
    if (activeMeetingId && extParticipantId && activeSettings?.serverUrl) {
      postRoomAction({ action: 'leave', participantId: extParticipantId });
    }
    for (const p of pendingFragments.values()) {
      clearTimeout(p.timer);
    }
    pendingFragments.clear();
    activeMicStream = null;
    micResetFn = null;

    const pipelines = [...activePipelines];
    activePipelines = [];
    await Promise.allSettled(pipelines.map((p) => p.stop()));

    if (activeMeetingId && activeSettings?.serverUrl) {
      const serverUrl = activeSettings.serverUrl.replace(/\/+$/, '');
      fetch(`${serverUrl}/api/translate?meetingId=${encodeURIComponent(activeMeetingId)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }

    reconcilerState.clear();
    queues.clear();
    rollingContext = [];
    activeMeetingId = '';
    extParticipantId = '';
    activeTabId = null;
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === 'SET_MEET_MIC_MUTED') {
      isMeetMicMuted = Boolean(message.muted);
      if (activeMicStream) {
        activeMicStream.getAudioTracks().forEach((t) => {
          t.enabled = !isMeetMicMuted;
        });
      }
      if (isMeetMicMuted) {
        const pending = pendingFragments.get('meet-local-mic');
        if (pending) {
          clearTimeout(pending.timer);
          pendingFragments.delete('meet-local-mic');
        }
      }
      if (micResetFn) micResetFn();
      if (activeMeetingId && extParticipantId && activeSettings) {
        postRoomAction({
          message: {
            type: 'participant-state',
            roomId: activeMeetingId,
            senderId: extParticipantId,
            timestamp: Date.now(),
            isMuted: isMeetMicMuted,
            preferredLanguage: activeSettings.myLanguage || 'en',
            autoDetectLanguage: true,
            name: 'Meet Participant',
          },
        });
      }
      sendToBackground({
        type: 'CAPTURE_STATUS',
        tabId: activeTabId,
        lane: 'mic',
        status: isMeetMicMuted ? 'muted' : 'listening',
        level: 0,
      });
      return false;
    }

    if (message.type === 'UPDATE_OFFSCREEN_SETTINGS' && message.settings) {
      activeSettings = message.settings;
      if (activeMeetingId && extParticipantId) {
        postRoomAction({
          message: {
            type: 'participant-state',
            roomId: activeMeetingId,
            senderId: extParticipantId,
            timestamp: Date.now(),
            isMuted: isMeetMicMuted,
            preferredLanguage: activeSettings.myLanguage || 'en',
            autoDetectLanguage: true,
            name: 'Meet Participant',
          },
        });
      }
      return false;
    }

    if (message.type === 'START_OFFSCREEN_CAPTURE') {
      (async () => {
        await stopAll();
        isStopping = false;
        isMeetMicMuted = Boolean(message.initialMeetMuted);
        activeMeetingId =
          message.meetRoomId || `meet-${Date.now().toString(36)}`;
        extParticipantId = `ext-${Math.random().toString(36).slice(2, 8)}`;
        activeTabId = message.tabId;
        activeSettings = message.settings;

        postRoomAction({
          action: 'join',
          participant: {
            participantId: extParticipantId,
            name: 'Meet Participant',
            preferredLanguage: activeSettings?.myLanguage || 'en',
            autoDetectLanguage: true,
            isMuted: isMeetMicMuted,
            isSpeaking: false,
            audioLevel: 0,
            joinedAt: Date.now(),
          },
        });
        roomHeartbeatTimer = setInterval(() => {
          if (activeMeetingId && extParticipantId) {
            postRoomAction({
              action: 'heartbeat',
              participantId: extParticipantId,
            });
          }
        }, 15_000);

        try {
          const tabStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              mandatory: {
                chromeMediaSource: 'tab',
                chromeMediaSourceId: message.streamId,
              },
            },
            video: false,
          });

          const remotePipeline = await startTrackPipeline({
            stream: tabStream,
            lane: 'tab',
            speakerId: 'meet-remote',
            speakerName: 'Meet Speaker',
            sourceLanguage: activeSettings.remoteSourceLang || 'hi',
            targetLanguage: activeSettings.targetLanguage || 'en',
            playbackToDestination: !activeSettings.muteRawTabAudio,
          });
          activePipelines.push(remotePipeline);

          if (activeSettings.translateMyMic) {
            try {
              const micStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                  echoCancellation: true,
                  noiseSuppression: true,
                  autoGainControl: true,
                },
                video: false,
              });
              activeMicStream = micStream;
              micStream.getAudioTracks().forEach((t) => {
                t.enabled = !isMeetMicMuted;
              });
              const micPipeline = await startTrackPipeline({
                stream: micStream,
                lane: 'mic',
                speakerId: 'meet-local-mic',
                speakerName: 'You (Mic)',
                sourceLanguage: activeSettings.myLanguage || activeSettings.mySourceLang || 'en',
                targetLanguage: activeSettings.myLanguage || activeSettings.myTargetLang || 'en',
                playbackToDestination: false,
              });
              micResetFn = micPipeline.resetBuffer;
              activePipelines.push(micPipeline);
              sendToBackground({
                type: 'CAPTURE_STATUS',
                tabId: activeTabId,
                lane: 'mic',
                status: isMeetMicMuted ? 'muted' : 'listening',
                level: 0,
              });
            } catch {
              sendToBackground({
                type: 'CAPTURE_STATUS',
                tabId: activeTabId,
                lane: 'mic',
                status: 'unavailable',
                level: 0,
              });
              sendToBackground({
                type: 'CAPTURE_ERROR',
                tabId: activeTabId,
                error:
                  'Mic access blocked. Click Allow Mic in the Translator popup to see your own speech.',
              });
            }
          }

          sendToBackground({
            type: 'CAPTURE_STATUS',
            tabId: activeTabId,
            lane: 'tab',
            status: 'listening',
            level: 0,
          });
          sendResponse({ ok: true, meetingId: activeMeetingId });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to capture tab audio';
          sendToBackground({
            type: 'CAPTURE_ERROR',
            tabId: activeTabId,
            error: msg,
          });
          sendResponse({ ok: false, error: msg });
        }
      })();
      return true;
    }

    if (message.type === 'STOP_OFFSCREEN_CAPTURE') {
      void stopAll().then(() => sendResponse({ ok: true }));
      return true;
    }

    return false;
  });
})();
