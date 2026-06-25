// js/main.js — entry point: wires all modules together
import {
  activeTrack, tracks, activeTrackIdx, duration,
  videoFileName, videoFileSize, videoWidth, videoHeight, videoFPS,
  subFontScale, setSubFontScale, setVideoFPS,
  FONT_SCALE_MIN, FONT_SCALE_MAX, FONT_SCALE_DEFAULT
} from './state.js';
import { fmtTs, parseTs, clamp, escapeHtml } from './cues.js';
import { initTheme } from './theme.js';
import { drawTimeline, initTimelineInteraction, initTimelineZoom, centerViewOnPlayhead } from './timeline.js';
import { updateSubtitle, updateSubtitleSize } from './overlay.js';
import { refreshUndoButtonState, pushUndo, snapshotCues, applyUndo, undoTextTimer, setUndoTextTimer } from './undo.js';
import { initSearch, syncSearchUI, updateSearchMsg, getSearchMatches } from './search.js';
import { saveVTT, openVTTFilePicker, openVideoFilePicker, loadMuxVideo, initDragDrop, scheduleSave, refreshSaveButtonState, setDot } from './fileio.js';
import { renderTabBar, renderCueList, updateActiveCue, updateQualityPanel, refreshCueTs, addCue, refreshAddCueButtonState, refreshExtendButtonState, extendCueToNext, updateLeftHeader } from './cuelist.js';
import { initTranscribeUI, updateTranscribeUI, txShowConsentOrProceed } from './transcribe.js';
import { initTranslateUI, updateTranslateUI } from './translate.js';

// ═══════════════════════════════════════════════════════
//  HELPERS
// ═══════════════════════════════════════════════════════
function formatFileSize(bytes) {
  if (bytes == null || bytes === 0) return null;
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

// ═══════════════════════════════════════════════════════
//  DOM REFS
// ═══════════════════════════════════════════════════════
const vid = document.getElementById('vid');

// ═══════════════════════════════════════════════════════
//  RENDER ALL  (central refresh)
// ═══════════════════════════════════════════════════════
function renderAll() {
  renderTabBar(renderAll, drawTimeline);
  renderCueList(drawTimeline);
  drawTimeline();
  const track = activeTrack();
  document.getElementById('cue-count').textContent = track ? `${track.cues.length} cues` : '0 cues';
  refreshSaveButtonState();
  refreshUndoButtonState();
  refreshAddCueButtonState();
  refreshExtendButtonState();
  syncSearchUI();
  updateSearchMsg();
  updateSubtitle();
  updateSubtitleSize();
  updateTranscribeUI();
  updateTranslateUI();
  updateStatusDisplay();
  updateLeftHeader(renderAll, drawTimeline);
  updateQualityPanel(track ? track.qualityPanelIdx : -1);
}

// ═══════════════════════════════════════════════════════
//  RESIZERS
// ═══════════════════════════════════════════════════════
const LEFT_PANEL_MIN = 310;
const LEFT_PANEL_MAX_FRAC = 0.5;
let leftPanelWidth = 310;
let mainResizeStartX = 0;
let mainResizeStartW = 0;

function initMainResizer() {
  const main = document.getElementById('main');
  const resizer = document.getElementById('main-resizer');
  main.style.setProperty('--left-width', leftPanelWidth + 'px');
  resizer.addEventListener('mousedown', e => {
    e.preventDefault();
    mainResizeStartX = e.clientX;
    mainResizeStartW = leftPanelWidth;
    const onMove = (e2) => {
      const maxW = window.innerWidth * LEFT_PANEL_MAX_FRAC;
      leftPanelWidth = Math.round(clamp(mainResizeStartW + (e2.clientX - mainResizeStartX), LEFT_PANEL_MIN, maxW));
      main.style.setProperty('--left-width', leftPanelWidth + 'px');
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}
initMainResizer();

const TL_HEIGHT_MIN = 120;
const TL_HEIGHT_MAX_FRAC = 0.4;
let tlHeight = 180;

function initTlResizer() {
  const resizer = document.getElementById('tl-resizer');
  document.body.style.setProperty('--tl-height', tlHeight + 'px');
  resizer.addEventListener('mousedown', e => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = tlHeight;
    const onMove = (e2) => {
      const maxH = Math.max(TL_HEIGHT_MIN, window.innerHeight * TL_HEIGHT_MAX_FRAC);
      tlHeight = Math.round(clamp(startH - (e2.clientY - startY), TL_HEIGHT_MIN, maxH));
      document.body.style.setProperty('--tl-height', tlHeight + 'px');
      drawTimeline();
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}
initTlResizer();

// ═══════════════════════════════════════════════════════
//  VIDEO CONTROLS
// ═══════════════════════════════════════════════════════
let rafId = null;
let briefTimer = null;

function togglePlay() { vid.paused ? vid.play() : vid.pause(); }

function getFPS() { return videoFPS; }

function measureVideoFPS() {
  if (typeof vid.requestVideoFrameCallback !== 'function') return;
  let lastMediaTime = null;
  const onFrame = (now, metadata) => {
    if (lastMediaTime !== null && metadata.mediaTime !== lastMediaTime) {
      const delta = metadata.mediaTime - lastMediaTime;
      if (delta > 0) setVideoFPS(Math.round(1 / delta));
    }
    lastMediaTime = metadata.mediaTime;
    if (!vid.paused) vid.requestVideoFrameCallback(onFrame);
  };
  vid.requestVideoFrameCallback(onFrame);
}

function stepFrame(dir) {
  clearTimeout(briefTimer);
  vid.pause();
  vid.currentTime = clamp(vid.currentTime + dir / getFPS(), 0, duration || 0);
  vid.play().catch(() => {});
  briefTimer = setTimeout(() => vid.pause(), 100);
}

function startRaf() {
  rafId = requestAnimationFrame(() => { tick(); if (!vid.paused) startRaf(); });
}

function tick() {
  updateTimeDisp();
  updateSubtitle();
  updateActiveCue();
  drawTimeline();
}

function updateTimeDisp() {
  document.getElementById('time-current').textContent = fmtTs(vid.currentTime);
  document.getElementById('time-duration').textContent = fmtTs(duration);
}

document.getElementById('btn-play').addEventListener('click', togglePlay);
document.getElementById('btn-prev').addEventListener('click', () => stepFrame(-1));
document.getElementById('btn-next').addEventListener('click', () => stepFrame(1));
document.getElementById('btn-font-up').addEventListener('click', () => {
  setSubFontScale(clamp(subFontScale + 0.05, FONT_SCALE_MIN, FONT_SCALE_MAX));
  updateSubtitleSize();
});
document.getElementById('btn-font-down').addEventListener('click', () => {
  setSubFontScale(clamp(subFontScale - 0.05, FONT_SCALE_MIN, FONT_SCALE_MAX));
  updateSubtitleSize();
});
document.getElementById('font-scale-disp').addEventListener('click', () => {
  setSubFontScale(FONT_SCALE_DEFAULT);
  updateSubtitleSize();
});

vid.addEventListener('play', () => {
  document.getElementById('btn-play').textContent = '\u23F8';
  measureVideoFPS();
  startRaf();
});
vid.addEventListener('pause', () => {
  document.getElementById('btn-play').textContent = '\u25B6';
  cancelAnimationFrame(rafId);
  tick();
});
vid.addEventListener('seeked', tick);

// ═══════════════════════════════════════════════════════
//  TIME DISPLAY CLICK
// ═══════════════════════════════════════════════════════
document.getElementById('time-current').addEventListener('click', () => {
  if (duration <= 0) return;
  const raw = prompt('Go to time (HH:MM:SS.mmm or MM:SS.mmm):', fmtTs(vid.currentTime));
  if (raw == null || raw.trim() === '') return;
  const val = parseTs(raw.trim());
  if (!isNaN(val) && val >= 0) {
    vid.currentTime = clamp(val, 0, duration);
    centerViewOnPlayhead();
    tick();
  }
});

// ═══════════════════════════════════════════════════════
//  SUBTITLE SIZE SCROLL + RESIZE OBSERVER
// ═══════════════════════════════════════════════════════
document.getElementById('video-wrap').addEventListener('wheel', e => {
  e.preventDefault();
  const dir = e.deltaY < 0 ? 1 : -1;
  setSubFontScale(clamp(subFontScale + dir * 0.01, FONT_SCALE_MIN, FONT_SCALE_MAX));
  updateSubtitleSize();
}, { passive: false });

new ResizeObserver(updateSubtitleSize).observe(vid);

// ═══════════════════════════════════════════════════════
//  STATUS DISPLAY
// ═══════════════════════════════════════════════════════
const videoIconSvg = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>';
const vttIconSvg   = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>';

function getVideoTooltip() {
  const lines = [];
  if (videoFileSize != null) lines.push('Size: ' + formatFileSize(videoFileSize));
  if (duration > 0) lines.push('Duration: ' + fmtTs(duration));
  if (videoWidth != null && videoHeight != null && videoWidth > 0) lines.push('Resolution: ' + videoWidth + '\u00d7' + videoHeight);
  if (videoFPS != null && videoFPS > 0) lines.push('Frame rate: ' + videoFPS + ' fps');
  return lines.length ? lines.join('\n') : null;
}

function getVTTTooltip() {
  const track = activeTrack();
  if (!track) return null;
  const lines = [];
  const cues = track.cues;
  if (cues.length > 0) {
    lines.push('Cue count: ' + cues.length);
    const start = Math.min(...cues.map(c => c.start));
    const end = Math.max(...cues.map(c => c.end));
    lines.push('Time span: ' + fmtTs(start) + ' \u2013 ' + fmtTs(end));
  }
  return lines.length ? lines.join('\n') : null;
}

function updateStatusDisplay() {
  const el = document.getElementById('status-txt');
  const track = activeTrack();
  if (!videoFileName && !track) {
    el.textContent = 'No files loaded';
    return;
  }
  const parts = [];
  if (videoFileName) {
    parts.push(`<span class="status-file" data-type="video">${videoIconSvg}<span>${escapeHtml(videoFileName)}</span></span>`);
  }
  if (track) {
    parts.push(`<span class="status-file" data-type="vtt">${vttIconSvg}<span>${escapeHtml(track.label)}</span></span>`);
  }
  el.innerHTML = parts.join('<span class="status-sep"> \u00b7 </span>');
}

let fileInfoTooltipHideTimer = null;
document.getElementById('status-area').addEventListener('mouseenter', e => {
  const fileSpan = e.target.closest('.status-file');
  if (!fileSpan) return;
  clearTimeout(fileInfoTooltipHideTimer);
  const type = fileSpan.dataset.type;
  const raw = type === 'video' ? getVideoTooltip() : getVTTTooltip();
  const tipEl = document.getElementById('file-info-tooltip');
  if (!raw) { tipEl.classList.remove('visible'); return; }
  tipEl.innerHTML = raw.split('\n').map(line => '<span class="file-info-line">' + escapeHtml(line) + '</span>').join('');
  const rect = fileSpan.getBoundingClientRect();
  let left = rect.left;
  const top = rect.bottom + 6;
  const maxLeft = window.innerWidth - 290;
  if (left > maxLeft) left = maxLeft;
  if (left < 10) left = 10;
  tipEl.style.left = left + 'px';
  tipEl.style.top = top + 'px';
  tipEl.classList.add('visible');
}, true);
document.getElementById('status-area').addEventListener('mouseleave', e => {
  if (e.relatedTarget && document.getElementById('file-info-tooltip').contains(e.relatedTarget)) return;
  fileInfoTooltipHideTimer = setTimeout(() => {
    document.getElementById('file-info-tooltip').classList.remove('visible');
  }, 150);
}, true);

// ═══════════════════════════════════════════════════════
//  FILE BUTTONS
// ═══════════════════════════════════════════════════════
document.getElementById('btn-vid').addEventListener('click', () => openVideoFilePicker(drawTimeline, renderAll));
document.getElementById('btn-vtt').addEventListener('click', () => openVTTFilePicker(drawTimeline, renderAll));

// ── Mux playback ID modal ──────────────────────────────
(function initMuxModal() {
  const modal = document.getElementById('mux-modal');
  const input = document.getElementById('mux-playback-id');
  const errEl = document.getElementById('mux-modal-error');
  const loadBtn = document.getElementById('mux-load');
  if (!modal || !input) return;

  function open() {
    errEl.style.display = 'none';
    modal.classList.remove('hidden');
    setTimeout(() => input.focus(), 0);
  }
  function close() { modal.classList.add('hidden'); }
  function showError(msg) {
    errEl.textContent = msg;
    errEl.style.display = '';
  }

  async function submit() {
    const id = input.value.trim();
    if (!/^[A-Za-z0-9]{10,200}$/.test(id)) {
      showError('That doesn’t look like a valid Mux playback ID.');
      return;
    }
    errEl.style.display = 'none';
    loadBtn.disabled = true;
    const prevLabel = loadBtn.textContent;
    loadBtn.textContent = 'Loading…';
    try {
      await loadMuxVideo(id, drawTimeline, renderAll);
      close();
    } catch (e) {
      showError(e.message || 'Could not load this Mux video.');
    } finally {
      loadBtn.disabled = false;
      loadBtn.textContent = prevLabel;
    }
  }

  document.getElementById('btn-mux').addEventListener('click', open);
  loadBtn.addEventListener('click', submit);
  document.getElementById('mux-cancel').addEventListener('click', close);
  document.getElementById('mux-modal-close').addEventListener('click', close);
  modal.addEventListener('click', e => { if (e.target === modal) close(); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
})();
document.getElementById('btn-save').addEventListener('click', () => saveVTT());
document.getElementById('btn-undo').addEventListener('click', () => applyUndo(renderAll));
document.getElementById('btn-add-cue').addEventListener('click', () => addCue(drawTimeline));
document.getElementById('btn-extend-next').addEventListener('click', () => {
  const track = activeTrack();
  if (!track || track.qualityPanelIdx < 0) return;
  extendCueToNext(track.qualityPanelIdx, drawTimeline);
});

// ═══════════════════════════════════════════════════════
//  EMPTY STATE CLICK HANDLERS
// ═══════════════════════════════════════════════════════
document.getElementById('cue-list').addEventListener('click', (e) => {
  const track = activeTrack();
  if ((!track || track.cues.length === 0) && !e.target.closest('button')) {
    openVTTFilePicker(drawTimeline, renderAll);
  }
});

document.getElementById('tl-area').addEventListener('click', (e) => {
  if (!videoFileName) openVideoFilePicker(drawTimeline, renderAll);
});

// ═══════════════════════════════════════════════════════
//  KEYBOARD SHORTCUTS
// ═══════════════════════════════════════════════════════
document.addEventListener('keydown', e => {
  const inInput = e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT';
  if ((e.code === 'Space' || (e.key === 's' && !e.metaKey && !e.ctrlKey)) && !inInput) { e.preventDefault(); togglePlay(); }
  if ((e.code === 'ArrowLeft'  || e.key === 'a') && !inInput) { e.preventDefault(); stepFrame(-1); }
  if ((e.code === 'ArrowRight' || e.key === 'd') && !inInput) { e.preventDefault(); stepFrame(1); }
  if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); saveVTT(); }
  if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !e.shiftKey) {
    e.preventDefault();
    clearTimeout(undoTextTimer);
    document.querySelectorAll('.cue-ta').forEach(ta => {
      if (ta._undoPending) {
        pushUndo(ta._undoSnapshot);
        ta._undoPending = false;
        ta._undoSnapshot = null;
      }
    });
    applyUndo(renderAll);
  }
});

// ═══════════════════════════════════════════════════════
//  TRANSCRIBE EVENT
// ═══════════════════════════════════════════════════════
document.addEventListener('transcribe-request', () => txShowConsentOrProceed());

// ═══════════════════════════════════════════════════════
//  WELCOME MODAL
// ═══════════════════════════════════════════════════════
(function initWelcomeModal() {
  const modal = document.getElementById('welcome-modal');
  if (!modal) return;
  const isMobile = window.matchMedia('(max-width: 768px)').matches;
  if (isMobile) {
    document.body.classList.add('mobile-app');
    modal.classList.add('mobile-only');
    modal.classList.remove('hidden');
    const desktopBlock = modal.querySelector('.welcome-desktop');
    const mobileBlock = modal.querySelector('.welcome-mobile');
    if (desktopBlock) desktopBlock.style.display = 'none';
    if (mobileBlock) mobileBlock.style.display = '';
  } else {
    const closeBtn = document.getElementById('welcome-modal-close');
    function closeWelcome() { modal.classList.add('hidden'); }
    function openWelcome() { modal.classList.remove('hidden'); }
    if (closeBtn) closeBtn.addEventListener('click', closeWelcome);
    modal.addEventListener('click', function (e) {
      if (e.target === modal) closeWelcome();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
        closeWelcome();
        e.preventDefault();
      }
    }, true);
    const titleEl = document.querySelector('.app-title');
    if (titleEl) titleEl.addEventListener('click', openWelcome);
  }
})();

// ═══════════════════════════════════════════════════════
//  INITIALIZE
// ═══════════════════════════════════════════════════════
initTheme(drawTimeline);
initSearch(() => renderCueList(drawTimeline), drawTimeline);
initDragDrop(drawTimeline, renderAll);
initTimelineInteraction(renderAll, refreshCueTs, updateQualityPanel);
initTimelineZoom(drawTimeline);
initTranscribeUI(renderAll);
initTranslateUI();

refreshSaveButtonState();
refreshAddCueButtonState();
refreshUndoButtonState();
drawTimeline();
window.addEventListener('resize', drawTimeline);
