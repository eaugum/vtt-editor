// js/fileio.js — per-track file I/O
import {
  activeTrack,
  setVideoFileName, setVideoFileSize,
  setVideoWidth, setVideoHeight,
  setDuration, setTlZoom, setTlScrollT,
  setWaveformPeaks, setWaveformLoading,
  setVideoSource, setMuxPlaybackId,
  videoFileName,
} from './state.js';
import { parseVTT, serializeVTT } from './cues.js';
import { createTrack } from './tracks.js';
import { loadWaveform } from './waveform.js';

export let _capturedVideoFile = null;

let saveTimer = null;

// ═══════════════════════════════════════════════════════
//  LOAD VIDEO
// ═══════════════════════════════════════════════════════
export async function loadVideoFile(file, drawTimeline, renderAll) {
  setVideoWidth(null);
  setVideoHeight(null);
  _capturedVideoFile = file;
  teardownHls();

  const vid = document.getElementById('vid');
  vid.removeAttribute('poster');
  vid.src = URL.createObjectURL(file);
  vid.load();
  vid.addEventListener('loadedmetadata', () => {
    setDuration(vid.duration);
    setVideoWidth(vid.videoWidth);
    setVideoHeight(vid.videoHeight);
    setTlZoom(1);
    setTlScrollT(0);
    const zoomEl = document.getElementById('tl-zoom-label');
    if (zoomEl) zoomEl.textContent = '1\u00d7';
    const zo = document.getElementById('tl-zoom-out');
    const zi = document.getElementById('tl-zoom-in');
    if (zo) zo.disabled = true;
    if (zi) zi.disabled = false;
    renderAll();
  }, { once: true });

  setVideoSource('local');
  setMuxPlaybackId(null);
  setVideoFileName(file.name);
  setVideoFileSize(file.size);
  document.getElementById('tl-area').classList.remove('tl-area-no-video');

  setWaveformPeaks(null);
  setWaveformLoading(true);
  drawTimeline();
  loadWaveform(file, drawTimeline);
}

// ═══════════════════════════════════════════════════════
//  LOAD VIDEO FROM MUX  (HLS stream, no local file)
// ═══════════════════════════════════════════════════════
let _hls = null;

function teardownHls() {
  if (_hls) {
    try { _hls.destroy(); } catch (_) {}
    _hls = null;
  }
}

export function loadMuxVideo(playbackId, drawTimeline, renderAll) {
  return new Promise((resolve, reject) => {
    const vid = document.getElementById('vid');
    teardownHls();
    _capturedVideoFile = null;
    setVideoWidth(null);
    setVideoHeight(null);

    const src = `https://stream.mux.com/${playbackId}.m3u8`;
    vid.poster = `https://image.mux.com/${playbackId}/thumbnail.jpg`;

    let settled = false;
    const onMeta = () => {
      if (settled) return;
      settled = true;
      setDuration(vid.duration);
      setVideoWidth(vid.videoWidth);
      setVideoHeight(vid.videoHeight);
      setTlZoom(1);
      setTlScrollT(0);
      const zoomEl = document.getElementById('tl-zoom-label');
      if (zoomEl) zoomEl.textContent = '1×';
      const zo = document.getElementById('tl-zoom-out');
      const zi = document.getElementById('tl-zoom-in');
      if (zo) zo.disabled = true;
      if (zi) zi.disabled = false;

      setVideoSource('mux');
      setMuxPlaybackId(playbackId);
      setVideoFileName(`Mux · ${playbackId}`);
      setVideoFileSize(null);
      document.getElementById('tl-area').classList.remove('tl-area-no-video');

      // Streamed source has no local bytes — no waveform.
      setWaveformPeaks(null);
      setWaveformLoading(false);
      renderAll();
      drawTimeline();
      resolve();
    };
    const fail = (msg) => {
      if (settled) return;
      settled = true;
      teardownHls();
      reject(new Error(msg));
    };

    vid.addEventListener('loadedmetadata', onMeta, { once: true });

    if (vid.canPlayType('application/vnd.apple.mpegurl')) {
      // Safari / iOS play HLS natively
      vid.addEventListener('error', () => fail('Could not load this Mux video. Check the playback ID.'), { once: true });
      vid.src = src;
      vid.load();
    } else if (window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls();
      _hls = hls;
      hls.on(window.Hls.Events.ERROR, (_evt, data) => {
        if (!data || !data.fatal) return;
        const msg = data.response && (data.response.code === 403)
          ? 'This Mux video uses a signed playback policy, which is not supported. Only public playback IDs work.'
          : 'Could not load this Mux video. Check the playback ID.';
        fail(msg);
      });
      hls.loadSource(src);
      hls.attachMedia(vid);
    } else {
      fail('Your browser does not support HLS streaming.');
    }
  });
}

// ═══════════════════════════════════════════════════════
//  LOAD VTT  (creates a new track)
// ═══════════════════════════════════════════════════════
export async function loadVTTFile(file, drawTimeline, renderAll, handle = null, fromPicker = false) {
  const cues = parseVTT(await file.text());
  const label = file.name.replace(/\.vtt$/i, '');

  createTrack({ label, cues, fileHandle: handle, fileHandleFromPicker: fromPicker });

  refreshSaveButtonState();
  setDot('saved');

  if (renderAll) renderAll();
  drawTimeline();
}

// ═══════════════════════════════════════════════════════
//  SAVE VTT  (active track)
// ═══════════════════════════════════════════════════════
export async function saveVTT() {
  const track = activeTrack();
  if (!track) return;

  if (track.fileHandleFromPicker && track.fileHandle) {
    // ── Opened via button (showOpenFilePicker) ──────────────
    setDot('saving');
    try {
      const perm = await track.fileHandle.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') { setDot('error'); return; }
      const w = await track.fileHandle.createWritable();
      await w.write(serializeVTT(track.cues));
      await w.close();
      setDot('saved');
      refreshSaveButtonState();
    } catch (e) { console.error(e); setDot('error'); }

  } else {
    // ── No handle, or handle from drag & drop ───────────────
    const origName = track.fileHandle
      ? await track.fileHandle.getFile().then(f => f.name).catch(() => 'undertekster.vtt')
      : 'subtitles.vtt';
    const opts = {
      suggestedName: origName,
      types: [{ description: 'WebVTT', accept: { 'text/vtt': ['.vtt'] } }],
    };
    if (track.fileHandle) opts.startIn = track.fileHandle;

    let newHandle;
    try { newHandle = await showSaveFilePicker(opts); }
    catch (e) { setDot('error'); return; }

    // Replace drop handle with new picker handle so subsequent saves skip the dialog
    track.fileHandle = newHandle;
    track.fileHandleFromPicker = true;

    setDot('saving');
    try {
      const perm = await track.fileHandle.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') { setDot('error'); return; }
      const w = await track.fileHandle.createWritable();
      await w.write(serializeVTT(track.cues));
      await w.close();
      setDot('saved');
      refreshSaveButtonState();
    } catch (e) { console.error(e); setDot('error'); }
  }
}

// ═══════════════════════════════════════════════════════
//  AUTOSAVE  (per-track, 900ms debounce)
// ═══════════════════════════════════════════════════════
export function scheduleSave() {
  const track = activeTrack();
  if (!track || !track.fileHandle || !track.fileHandleFromPicker) {
    setDot('needs-save');
  } else {
    setDot('dirty');
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(autoSave, 900);
}

export async function autoSave() {
  const track = activeTrack();
  if (!track || !track.fileHandle || !track.fileHandleFromPicker) return;
  try {
    const w = await track.fileHandle.createWritable();
    await w.write(serializeVTT(track.cues));
    await w.close();
    setDot('saved');
  } catch (_) {
    setDot('needs-save');
  }
}

// ═══════════════════════════════════════════════════════
//  SAVE BUTTON STATE
// ═══════════════════════════════════════════════════════
export function refreshSaveButtonState() {
  const track = activeTrack();
  const canSave = track
    ? (track.cues.length > 0 || !!track.fileHandle)
    : false;
  const btn = document.getElementById('btn-save');
  if (btn) btn.disabled = !canSave;
}

export function setDot(state) {
  const btn = document.getElementById('btn-save');
  const label = document.getElementById('btn-save-label');
  if (!btn || !label) return;
  btn.classList.remove('dirty', 'saving', 'saved', 'error', 'needs-save');
  if (state && state !== 'idle') btn.classList.add(state);
  label.textContent = state === 'saving' ? 'Saving' : state === 'saved' ? 'Saved' : 'Save';
}

// ═══════════════════════════════════════════════════════
//  FILE PICKERS
// ═══════════════════════════════════════════════════════
export async function openVTTFilePicker(drawTimeline, renderAll) {
  try {
    const [fh] = await showOpenFilePicker({
      types: [{
        description: 'WebVTT',
        accept: { 'text/vtt': ['.vtt'], 'text/plain': ['.vtt'] }
      }],
      excludeAcceptAllOption: false
    });
    await loadVTTFile(await fh.getFile(), drawTimeline, renderAll, fh, true);
  } catch (e) {
    if (e.name !== 'AbortError') console.error(e);
  }
}

export async function openVideoFilePicker(drawTimeline, renderAll) {
  try {
    const [fh] = await showOpenFilePicker({
      types: [{ description: 'Video', accept: { 'video/*': ['.mp4', '.webm', '.mov', '.mkv'] } }]
    });
    await loadVideoFile(await fh.getFile(), drawTimeline, renderAll);
  } catch (e) {
    if (e.name !== 'AbortError') console.error(e);
  }
}

// ═══════════════════════════════════════════════════════
//  DRAG & DROP
// ═══════════════════════════════════════════════════════
export function initDragDrop(drawTimeline, renderAll) {
  let dragEnterCount = 0;

  document.addEventListener('dragenter', e => {
    if (!e.dataTransfer.types.includes('Files')) return;
    dragEnterCount++;
    document.getElementById('drop-overlay').classList.add('active');
  });

  document.addEventListener('dragleave', () => {
    dragEnterCount--;
    if (dragEnterCount <= 0) {
      dragEnterCount = 0;
      document.getElementById('drop-overlay').classList.remove('active');
    }
  });

  document.addEventListener('dragover', e => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });

  document.addEventListener('drop', async e => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragEnterCount = 0;
    document.getElementById('drop-overlay').classList.remove('active');

    // Collect all handle promises SYNCHRONOUSLY before any await —
    // DataTransfer items become stale after the first await
    const handlePromises = Array.from(e.dataTransfer.items)
      .filter(i => i.kind === 'file')
      .map(i => i.getAsFileSystemHandle().catch(() => null));
    const handles = await Promise.all(handlePromises);

    for (const handle of handles) {
      if (!handle) continue;
      const file = await handle.getFile();
      if (file.type.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/i.test(file.name)) {
        await loadVideoFile(file, drawTimeline, renderAll);
      } else if (file.name.endsWith('.vtt')) {
        await loadVTTFile(file, drawTimeline, renderAll, handle);
      }
    }
  });
}
