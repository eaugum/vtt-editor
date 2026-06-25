// js/transcribe.js — Claude transcription with multi-track support
import { videoFileName, duration, tracks, videoSource, muxPlaybackId } from './state.js';
import { fmtTs } from './cues.js';
import { createTrack } from './tracks.js';
import { _capturedVideoFile } from './fileio.js';

// ═══════════════════════════════════════════════════════
//  CLAUDE TRANSCRIPTION
// ═══════════════════════════════════════════════════════
let txPendingCues = null;
let txPendingUsage = null;
let txPendingLabel = null;

export function updateTranscribeUI() {
  const hasVideo = !!videoFileName && duration > 0;
  const hasCues  = tracks.some(t => t.cues.length > 0);

  const ctaEl  = document.getElementById('transcribe-cta');
  const lgBtn  = document.getElementById('btn-transcribe-lg');
  const smBtn  = document.getElementById('btn-transcribe-sm');
  const phText = document.getElementById('cue-placeholder-text');

  if (ctaEl)  ctaEl.classList.toggle('visible', hasVideo && !hasCues);
  if (lgBtn)  lgBtn.disabled = !hasVideo;
  if (smBtn)  smBtn.classList.toggle('visible', hasCues && hasVideo);
  if (phText) phText.textContent = hasVideo ? '' : 'Open a VTT file';
}

export function txShowConsentOrProceed() {
  if (!videoFileName) return;
  txOpenConsentModal();
}

function txOpenConsentModal() {
  const inp = document.getElementById('tx-apikey-input');
  if (inp && !inp.value) inp.value = txLoadApiKey();
  document.getElementById('consent-modal').classList.remove('hidden');
}
function txCloseConsentModal() {
  document.getElementById('consent-modal').classList.add('hidden');
}

export function txOpenProgressModal() {
  document.getElementById('progress-modal').classList.remove('hidden');
}
export function txCloseProgressModal() {
  document.getElementById('progress-modal').classList.add('hidden');
}

export function txOpenPreviewModal(previewCues, usage, label) {
  txPendingCues  = previewCues;
  txPendingUsage = usage;
  txPendingLabel = label;

  const listEl = document.getElementById('preview-cue-list');
  const metaEl = document.getElementById('preview-modal-meta');
  const tokenRow = document.getElementById('preview-token-row');

  metaEl.textContent = `${previewCues.length} cue${previewCues.length === 1 ? '' : 's'} generated`;

  if (previewCues.length === 0) {
    listEl.innerHTML = '<div class="preview-empty">No speech detected in the audio.</div>';
  } else {
    listEl.innerHTML = '';
    previewCues.forEach(c => {
      const item = document.createElement('div');
      item.className = 'preview-cue-item';
      const ts = document.createElement('div');
      ts.className = 'preview-cue-ts';
      ts.textContent = `${fmtTs(c.start)} → ${fmtTs(c.end)}`;
      const txt = document.createElement('div');
      txt.className = 'preview-cue-text';
      txt.textContent = c.text;
      item.append(ts, txt);
      listEl.appendChild(item);
    });
  }

  tokenRow.innerHTML = '';
  const makeBadge = (label, val) => {
    const b = document.createElement('span');
    b.className = 'token-badge';
    b.textContent = `${label}: ${typeof val === 'number' ? val.toLocaleString() : val}`;
    tokenRow.appendChild(b);
  };
  if (!usage) {
    makeBadge('Cost (USD)', 'Cost estimate unavailable');
  } else {
    const costText = typeof usage.estimatedCostUsd === 'number'
      ? '$' + usage.estimatedCostUsd.toFixed(4)
      : 'Cost estimate unavailable';
    makeBadge('Cost (USD)', costText);
    if (usage.audioDuration != null) {
      makeBadge('Duration', fmtTs(usage.audioDuration));
    }
    if (usage.detectedLanguage) {
      makeBadge('Language', usage.detectedLanguage);
    }
  }

  document.getElementById('preview-modal').classList.remove('hidden');
}
function txClosePreviewModal() {
  document.getElementById('preview-modal').classList.add('hidden');
  txPendingCues  = null;
  txPendingUsage = null;
  txPendingLabel = null;
}

export function txOpenErrorModal(msg) {
  document.getElementById('error-modal-msg').textContent = msg || 'Unknown error';
  document.getElementById('error-modal').classList.remove('hidden');
}
function txCloseErrorModal() {
  document.getElementById('error-modal').classList.add('hidden');
}

// ── Timer + log helpers ───────────────────────────────
let _txTimerStart = 0;
let _txTimerInterval = null;

function txTimerElapsed() {
  return ((Date.now() - _txTimerStart) / 1000);
}
function txFmtElapsed(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m + ':' + String(s).padStart(2, '0');
}
export function txStartTimer() {
  _txTimerStart = Date.now();
  const timerEl = document.getElementById('tx-timer');
  if (timerEl) timerEl.textContent = '0:00';
  clearInterval(_txTimerInterval);
  _txTimerInterval = setInterval(() => {
    const el = document.getElementById('tx-timer');
    if (el) el.textContent = txFmtElapsed(txTimerElapsed());
  }, 500);
}
export function txStopTimer() {
  clearInterval(_txTimerInterval);
  _txTimerInterval = null;
}

export function txLog(msg) {
  const logEl = document.getElementById('tx-log');
  const titleEl = document.getElementById('progress-modal-title');
  if (titleEl) titleEl.textContent = msg;
  if (!logEl) return;
  const ts = txFmtElapsed(txTimerElapsed());
  const line = document.createElement('div');
  line.className = 'tx-log-line';
  const tsSpan = document.createElement('span');
  tsSpan.className = 'tx-log-ts';
  tsSpan.textContent = ts;
  const msgSpan = document.createElement('span');
  msgSpan.className = 'tx-log-msg';
  msgSpan.textContent = msg;
  line.append(tsSpan, msgSpan);
  logEl.appendChild(line);
  logEl.scrollTop = logEl.scrollHeight;
}

export function txClearLog() {
  const logEl = document.getElementById('tx-log');
  if (logEl) logEl.innerHTML = '';
  const timerEl = document.getElementById('tx-timer');
  if (timerEl) timerEl.textContent = '0:00';
}

// ── PCM WAV encoder ──────────────────────────────────
function encodeWav(samples, sampleRate) {
  const numSamples = samples.length;
  const dataSize   = numSamples * 2;
  const buf        = new ArrayBuffer(44 + dataSize);
  const view       = new DataView(buf);
  function ws(off, str) {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  }
  ws(0, 'RIFF');
  view.setUint32(4,  36 + dataSize,   true);
  ws(8, 'WAVE');
  ws(12, 'fmt ');
  view.setUint32(16, 16,              true);
  view.setUint16(20, 1,               true);
  view.setUint16(22, 1,               true);
  view.setUint32(24, sampleRate,      true);
  view.setUint32(28, sampleRate * 2,  true);
  view.setUint16(32, 2,               true);
  view.setUint16(34, 16,              true);
  ws(36, 'data');
  view.setUint32(40, dataSize,        true);
  let off = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    off += 2;
  }
  return buf;
}

// ── Audio extraction ─────────────────────────────────
async function extractAudioMono(file) {
  txLog('Reading video file…');
  const arrayBuffer = await file.arrayBuffer();

  txLog('Decoding audio…');
  const audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
  let audioBuffer;
  try {
    audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
  } finally {
    await audioCtx.close();
  }

  const sampleRate = audioBuffer.sampleRate;
  txLog(`Audio decoded — ${audioBuffer.numberOfChannels}ch, ${sampleRate} Hz, ${audioBuffer.duration.toFixed(1)}s`);
  txLog('Mixing down to mono…');

  const numCh = audioBuffer.numberOfChannels;
  const len   = audioBuffer.length;
  const mono  = new Float32Array(len);
  for (let ch = 0; ch < numCh; ch++) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < len; i++) mono[i] += data[i] / numCh;
  }

  const WINDOW_SAMPLES  = Math.round(sampleRate * 0.02);
  const SILENCE_THRESH  = 0.006;
  const MIN_SPEECH_WIN  = 3;
  let silenceSamples = 0;
  let consecutive    = 0;
  for (let i = 0; i < len - WINDOW_SAMPLES; i += WINDOW_SAMPLES) {
    let sumSq = 0;
    for (let j = i; j < i + WINDOW_SAMPLES; j++) sumSq += mono[j] * mono[j];
    if (Math.sqrt(sumSq / WINDOW_SAMPLES) >= SILENCE_THRESH) {
      if (++consecutive >= MIN_SPEECH_WIN) {
        silenceSamples = Math.max(0, i - (MIN_SPEECH_WIN - 1) * WINDOW_SAMPLES);
        break;
      }
    } else {
      consecutive = 0;
    }
  }
  const silenceOffsetSec = silenceSamples / sampleRate;
  if (silenceOffsetSec > 0.1) {
    txLog(`Detected ${silenceOffsetSec.toFixed(2)}s leading silence — will offset cue times`);
  }

  const trimmed = silenceSamples > 0 ? mono.subarray(silenceSamples) : mono;
  return { mono: trimmed, sampleRate, silenceOffsetSec };
}

// ── Chunked base64 ───────────────────────────────────
function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const CHUNK = 8192;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

// ── Main transcription flow ──────────────────────────
async function txStartTranscription() {
  txCloseConsentModal();
  txClearLog();
  txOpenProgressModal();
  txStartTimer();

  if (videoSource !== 'mux' && !_capturedVideoFile) {
    txStopTimer();
    txCloseProgressModal();
    txOpenErrorModal('Video file is not available. Please reload the video and try again.');
    return;
  }

  const langSel = document.getElementById('tx-lang-select');
  const language = langSel ? langSel.value : 'auto';

  const apikeyInput = document.getElementById('tx-apikey-input');
  const clientKey = apikeyInput ? apikeyInput.value.trim() : '';
  txSaveApiKey(clientKey);

  if (videoSource === 'mux') {
    await txTranscribeMux(language, clientKey);
    return;
  }

  try {
    const { mono, sampleRate, silenceOffsetSec } = await extractAudioMono(_capturedVideoFile);

    const MAX_WAV_BYTES   = 3 * 1024 * 1024;
    const MAX_CHUNK_SAMP  = Math.floor((MAX_WAV_BYTES - 44) / 2);
    const totalSamples    = mono.length;
    const numChunks       = Math.ceil(totalSamples / MAX_CHUNK_SAMP);

    if (numChunks > 1) {
      txLog(`Audio too large for one request — splitting into ${numChunks} chunks…`);
    }

    const allCues = [];
    let   totalDuration    = 0;
    let   totalDurationSec = 0;
    let   detectedLanguage = null;
    let   totalCostUsd = 0;
    let   hasAnyUsage = false;
    let   hasEstimatedCost = false;

    for (let ci = 0; ci < numChunks; ci++) {
      const chunkStart  = ci * MAX_CHUNK_SAMP;
      const chunkEnd    = Math.min(chunkStart + MAX_CHUNK_SAMP, totalSamples);
      const chunkSamples = mono.subarray(chunkStart, chunkEnd);

      const chunkTimeOffset = silenceOffsetSec + (chunkStart / sampleRate);

      if (numChunks > 1) {
        const chunkStartSec = (chunkStart / sampleRate).toFixed(1);
        const chunkEndSec   = (chunkEnd   / sampleRate).toFixed(1);
        txLog(`Chunk ${ci + 1}/${numChunks}: ${chunkStartSec}s – ${chunkEndSec}s`);
      }

      txLog(`Encoding WAV (chunk ${ci + 1})…`);
      const wavBuf  = encodeWav(chunkSamples, sampleRate);
      const wavMB   = (wavBuf.byteLength / 1024 / 1024).toFixed(1);
      txLog(`Uploading ${wavMB} MB to Whisper…`);

      const waitingTimer = setTimeout(
        () => txLog(`Transcribing chunk ${ci + 1}/${numChunks}…`),
        2500
      );

      const resp = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: arrayBufferToBase64(wavBuf),
          mimeType: 'audio/wav',
          language,
          clientKey,
          audioOffset: chunkTimeOffset,
        }),
      });
      clearTimeout(waitingTimer);

      if (!resp.ok) {
        let errMsg = `Server error ${resp.status} on chunk ${ci + 1}`;
        try { const j = await resp.json(); errMsg = j.error || errMsg; } catch {}
        txStopTimer();
        txCloseProgressModal();
        txOpenErrorModal(errMsg);
        return;
      }

      const data = await resp.json();
      allCues.push(...(data.cues || []));
      if (data.usage) hasAnyUsage = true;
      if (data.usage?.audioDuration) totalDuration += data.usage.audioDuration;
      if (typeof data.usage?.audioDurationSeconds === 'number') {
        totalDurationSec += data.usage.audioDurationSeconds;
      }
      if (!detectedLanguage && data.usage?.detectedLanguage) {
        detectedLanguage = data.usage.detectedLanguage;
      }
      if (typeof data.usage?.estimatedCostUsd === 'number') {
        totalCostUsd += data.usage.estimatedCostUsd;
        hasEstimatedCost = true;
      }
    }

    txLog('All chunks done — merging cues…');
    allCues.sort((a, b) => a.start - b.start);

    txStopTimer();
    txCloseProgressModal();

    const usage = hasAnyUsage ? {
      estimatedCostUsd: hasEstimatedCost ? totalCostUsd : null,
      audioDuration: totalDurationSec > 0 ? Math.round(totalDurationSec) : (totalDuration || null),
      detectedLanguage: detectedLanguage || null,
    } : null;
    txOpenPreviewModal(allCues, usage, `AI — ${detectedLanguage || 'Unknown'}`);

  } catch (err) {
    txStopTimer();
    txCloseProgressModal();
    txOpenErrorModal(err.message || 'Network error — could not reach the transcription service.');
  }
}

// ── Mux server-side transcription ────────────────────
async function txTranscribeMux(language, clientKey) {
  txLog('Extracting audio from the Mux stream on the server…');
  const slowTimer = setTimeout(
    () => txLog('Still working — long videos take a while to download and transcribe…'),
    8000
  );

  try {
    const resp = await fetch('/api/transcribe-mux', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playbackId: muxPlaybackId, language, clientKey }),
    });
    clearTimeout(slowTimer);

    if (!resp.ok) {
      let errMsg = `Server error ${resp.status}`;
      try { const j = await resp.json(); errMsg = j.error || errMsg; } catch {}
      txStopTimer();
      txCloseProgressModal();
      txOpenErrorModal(errMsg);
      return;
    }

    const data = await resp.json();
    const cues = data.cues || [];
    cues.sort((a, b) => a.start - b.start);

    txStopTimer();
    txCloseProgressModal();

    const usage = data.usage || null;
    txOpenPreviewModal(cues, usage, `AI — ${usage?.detectedLanguage || 'Unknown'}`);
  } catch (err) {
    clearTimeout(slowTimer);
    txStopTimer();
    txCloseProgressModal();
    txOpenErrorModal(err.message || 'Network error — could not reach the transcription service.');
  }
}

// ── Approve import — creates a NEW TRACK ─────────────
export function txApproveImport(renderAll) {
  if (!txPendingCues) return;

  const label = txPendingLabel || `AI — ${txPendingUsage?.detectedLanguage || 'Unknown'}`;
  const cues = txPendingCues.map((c, i) => ({ id: Date.now() + i, start: c.start, end: c.end, text: c.text }));
  createTrack({ label, cues });

  txClosePreviewModal();
  updateTranscribeUI();
  if (renderAll) renderAll();
}

// ── API key persistence ──────────────────────────────
const TX_APIKEY_STORAGE = 'vtteditor_tx_apikey_v1';

export function txSaveApiKey(val) {
  if (val) localStorage.setItem(TX_APIKEY_STORAGE, val);
  else localStorage.removeItem(TX_APIKEY_STORAGE);
}
export function txLoadApiKey() {
  return localStorage.getItem(TX_APIKEY_STORAGE) || '';
}

// ── Wire up all modal buttons ────────────────────────
export function initTranscribeUI(renderAll) {
  const apikeyInput = document.getElementById('tx-apikey-input');
  const apikeyToggle = document.getElementById('tx-apikey-toggle');
  if (apikeyInput) apikeyInput.value = txLoadApiKey();
  if (apikeyToggle) {
    apikeyToggle.addEventListener('click', () => {
      const isPassword = apikeyInput.type === 'password';
      apikeyInput.type = isPassword ? 'text' : 'password';
      apikeyToggle.textContent = isPassword ? '🙈' : '👁';
    });
  }

  // Consent
  document.getElementById('consent-proceed').addEventListener('click', () => {
    txStartTranscription();
  });
  document.getElementById('consent-cancel').addEventListener('click', txCloseConsentModal);

  // Preview
  document.getElementById('preview-approve').addEventListener('click', () => txApproveImport(renderAll));
  document.getElementById('preview-cancel').addEventListener('click', txClosePreviewModal);

  // Error
  document.getElementById('error-retry').addEventListener('click', () => {
    txCloseErrorModal();
    txShowConsentOrProceed();
  });
  document.getElementById('error-cancel').addEventListener('click', txCloseErrorModal);
  document.getElementById('error-modal-close').addEventListener('click', txCloseErrorModal);

  // Close modals on backdrop click
  ['consent-modal', 'error-modal'].forEach(id => {
    document.getElementById(id).addEventListener('click', function(e) {
      if (e.target === this) {
        if (id === 'consent-modal') txCloseConsentModal();
        if (id === 'error-modal')   txCloseErrorModal();
      }
    });
  });

  // Transcribe buttons
  const btnLg = document.getElementById('btn-transcribe-lg');
  const btnSm = document.getElementById('btn-transcribe-sm');
  if (btnLg) btnLg.addEventListener('click', txShowConsentOrProceed);
  if (btnSm) btnSm.addEventListener('click', txShowConsentOrProceed);

  // Initial UI state
  updateTranscribeUI();
}
