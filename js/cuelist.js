// js/cuelist.js — tab bar, per-track cue list, cue manipulation, quality panel
let _dropdownCleanup = null;
import {
  tracks, activeTrackIdx, activeTrack,
  duration, videoFileName, MIN_DUR
} from './state.js';
import { fmtTs, clamp, escapeHtml, parseTs } from './cues.js';
import {
  createTrack, removeTrack, renameTrack,
  setActiveTrack, toggleTrackVisibility, canAddTrack, reorderTrack
} from './tracks.js';
import {
  pushUndo, snapshotCues, refreshUndoButtonState,
  undoTextTimer, setUndoTextTimer
} from './undo.js';
import { highlightText, getSearchMatches, updateSearchMsg } from './search.js';
import { scheduleSave, setDot, openVTTFilePicker, refreshSaveButtonState } from './fileio.js';

// ═══════════════════════════════════════════════════════
//  HELPERS
// ═══════════════════════════════════════════════════════
function autoResizeTa(ta) {
  ta.style.height = 'auto';
  ta.style.height = ta.scrollHeight + 'px';
}

// ═══════════════════════════════════════════════════════
//  QUALITY THRESHOLDS & HELPERS
// ═══════════════════════════════════════════════════════
const QT = {
  CPS_WARN:   17,
  CPS_ERROR:  20,
  CHARS_WARN: 37,
  CHARS_ERROR: 42,
  DUR_MIN_WARN:  0.833,
  DUR_MIN_ERROR: 0.5,
  DUR_MAX_WARN:  7,
  DUR_MAX_ERROR: 10,
  GAP_WARN:  0,
  GAP_ERROR: -0.001,
};

function cpsStatus(cps) {
  if (cps > QT.CPS_ERROR)  return 'error';
  if (cps > QT.CPS_WARN)   return 'warn';
  return 'ok';
}
function charsStatus(maxChars) {
  if (maxChars > QT.CHARS_ERROR) return 'error';
  if (maxChars > QT.CHARS_WARN)  return 'warn';
  return 'ok';
}
function durStatus(dur) {
  if (dur < QT.DUR_MIN_ERROR || dur > QT.DUR_MAX_ERROR) return 'error';
  if (dur < QT.DUR_MIN_WARN  || dur > QT.DUR_MAX_WARN)  return 'warn';
  return 'ok';
}
function gapStatus(gap) {
  if (gap == null) return 'na';
  if (gap <= QT.GAP_ERROR) return 'error';
  if (gap <= QT.GAP_WARN)  return 'warn';
  return 'ok';
}

function makeQmItem(label, valueText, status) {
  const item = document.createElement('span');
  item.className = 'qm-item';

  const dot = document.createElement('span');
  dot.className = 'qm-dot qm-' + status;

  const lbl = document.createElement('span');
  lbl.className = 'qm-label';
  lbl.textContent = label + ':';

  const val = document.createElement('span');
  val.className = 'qm-value';
  val.textContent = valueText;

  item.append(dot, lbl, val);
  return item;
}

// ═══════════════════════════════════════════════════════
//  TAB BAR
// ═══════════════════════════════════════════════════════
export function renderTabBar(renderAll, drawTimeline) {
  const bar = document.getElementById('tab-bar');
  if (!bar) return;

  if (tracks.length === 0) {
    bar.classList.remove('visible');
    bar.innerHTML = '';
    return;
  }

  bar.classList.add('visible');
  bar.innerHTML = '';

  const scrollArea = document.createElement('div');
  scrollArea.id = 'tab-bar-scroll';

  tracks.forEach((track, idx) => {
    const tab = document.createElement('div');
    tab.className = 'track-tab' + (idx === activeTrackIdx ? ' active' : '');

    const dot = document.createElement('span');
    dot.className = 'track-dot';
    dot.style.background = track.color;

    const label = document.createElement('span');
    label.className = 'track-label';
    label.textContent = track.label;

    const closeBtn = document.createElement('button');
    closeBtn.className = 'track-close';
    closeBtn.textContent = '\u00d7';
    closeBtn.title = 'Remove track';
    closeBtn.addEventListener('click', e => {
      e.stopPropagation();
      removeTrack(idx);
      renderAll();
      drawTimeline();
    });

    // Click tab → switch active track
    tab.addEventListener('click', () => {
      setActiveTrack(idx);
      renderAll();
      drawTimeline();
    });

    // Double-click label → inline rename
    label.addEventListener('dblclick', e => {
      e.stopPropagation();
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'track-label-input';
      input.value = track.label;
      label.replaceWith(input);
      input.focus();
      input.select();

      const finish = () => {
        const newName = input.value.trim() || track.label;
        renameTrack(idx, newName);
        const newLabel = document.createElement('span');
        newLabel.className = 'track-label';
        newLabel.textContent = newName;
        input.replaceWith(newLabel);
        // Re-attach dblclick for future renames — will re-render anyway on next renderTabBar
      };

      input.addEventListener('blur', finish);
      input.addEventListener('keydown', ev => {
        if (ev.key === 'Enter') { ev.preventDefault(); input.blur(); }
        if (ev.key === 'Escape') { input.value = track.label; input.blur(); }
      });
    });

    // Drag to reorder
    tab.draggable = true;
    tab.addEventListener('dragstart', e => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(idx));
      tab.style.opacity = '0.4';
    });
    tab.addEventListener('dragend', () => { tab.style.opacity = ''; });
    tab.addEventListener('dragover', e => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      tab.classList.add('drag-over');
    });
    tab.addEventListener('dragleave', () => { tab.classList.remove('drag-over'); });
    tab.addEventListener('drop', e => {
      e.preventDefault();
      tab.classList.remove('drag-over');
      const fromIdx = parseInt(e.dataTransfer.getData('text/plain'), 10);
      if (!isNaN(fromIdx) && fromIdx !== idx) {
        reorderTrack(fromIdx, idx);
        renderAll();
        drawTimeline();
      }
    });

    tab.append(dot, label, closeBtn);
    scrollArea.appendChild(tab);
  });

  bar.appendChild(scrollArea);

  // "+" button with dropdown
  const addWrap = document.createElement('div');
  addWrap.className = 'track-add-wrap';

  const addBtn = document.createElement('button');
  addBtn.className = 'track-add';
  addBtn.textContent = '+';
  addBtn.title = 'Add track';
  addBtn.disabled = !canAddTrack();

  const dropdown = document.createElement('div');
  dropdown.className = 'track-add-menu';

  const optImport = document.createElement('button');
  optImport.className = 'track-add-option';
  optImport.textContent = 'Import VTT';
  optImport.addEventListener('click', () => {
    dropdown.classList.remove('visible');
    openVTTFilePicker(drawTimeline, renderAll);
  });

  const optTranscribe = document.createElement('button');
  optTranscribe.className = 'track-add-option';
  optTranscribe.textContent = 'Transcribe with AI';
  optTranscribe.addEventListener('click', () => {
    dropdown.classList.remove('visible');
    document.dispatchEvent(new CustomEvent('transcribe-request'));
  });

  const optEmpty = document.createElement('button');
  optEmpty.className = 'track-add-option';
  optEmpty.textContent = 'Empty track';
  optEmpty.addEventListener('click', () => {
    dropdown.classList.remove('visible');
    createTrack();
    renderAll();
    drawTimeline();
  });

  dropdown.append(optImport, optTranscribe, optEmpty);

  addBtn.addEventListener('click', e => {
    e.stopPropagation();
    dropdown.classList.toggle('visible');
  });

  // Close dropdown on outside click (clean up previous listener)
  if (_dropdownCleanup) _dropdownCleanup();
  dropdown.addEventListener('click', e => e.stopPropagation());
  function closeDropdown() { dropdown.classList.remove('visible'); }
  document.addEventListener('click', closeDropdown);
  _dropdownCleanup = () => document.removeEventListener('click', closeDropdown);

  addWrap.append(addBtn, dropdown);
  bar.appendChild(addWrap);
}

// ═══════════════════════════════════════════════════════
//  CUE LIST
// ═══════════════════════════════════════════════════════
export function renderCueList(drawTimeline) {
  const container = document.getElementById('cue-list');
  if (!container) return;

  const track = activeTrack();

  if (!track || !track.cues.length) {
    const hasVideo = !!videoFileName && duration > 0;
    const hasTracks = tracks.length > 0;
    container.innerHTML = `<div class="placeholder" id="cue-placeholder">
      <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" opacity=".3">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
      </svg>
      <span id="cue-placeholder-text">${hasVideo ? '' : 'Open a VTT file'}</span>
      <div class="transcribe-cta${hasVideo ? ' visible' : ''}" id="transcribe-cta">
        <button type="button" class="btn-transcribe-lg" id="btn-transcribe-lg"${hasVideo ? '' : ' disabled'}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 2a10 10 0 1 0 10 10"/><path d="M12 8v4l3 3"/><path d="M19 3l2 2-6 6-2-2 6-6z"/></svg>
          Transcribe with AI
        </button>
        <span class="transcribe-cta-hint">Generate subtitles automatically from your video</span>
      </div>
    </div>`;
    const lgBtn = document.getElementById('btn-transcribe-lg');
    if (lgBtn) lgBtn.addEventListener('click', () => {
      document.dispatchEvent(new CustomEvent('transcribe-request'));
    });
    return;
  }

  container.innerHTML = '';
  const cues = track.cues;
  const hasSearch = track.searchQuery.length > 0;
  const searchQuery = track.searchQuery;
  const searchMatchSet = track.searchMatchSet;
  const vid = document.getElementById('vid');

  cues.forEach((cue, i) => {
    const isMatch = searchMatchSet.has(i);
    const card = document.createElement('div');
    let cls = 'cue-card';
    if (hasSearch) cls += isMatch ? ' search-match' : ' search-dim';
    card.className = cls;
    card.dataset.i = i;

    const num = document.createElement('div');
    num.className = 'cue-num';
    num.textContent = `#${i + 1}`;

    const ts = document.createElement('div');
    ts.className = 'cue-ts';
    const startSpan = document.createElement('span');
    startSpan.className = 'cue-ts-part';
    startSpan.textContent = fmtTs(cue.start);
    startSpan.title = 'Click to set start time';
    startSpan.dataset.i = i;
    startSpan.dataset.part = 'start';
    const endSpan = document.createElement('span');
    endSpan.className = 'cue-ts-part';
    endSpan.textContent = fmtTs(cue.end);
    endSpan.title = 'Click to set end time';
    endSpan.dataset.i = i;
    endSpan.dataset.part = 'end';
    ts.appendChild(startSpan);
    ts.appendChild(document.createTextNode(' \u2192 '));
    ts.appendChild(endSpan);

    const snippet = document.createElement('div');
    snippet.className = 'search-snippet';
    if (hasSearch && isMatch) snippet.innerHTML = highlightText(cue.text, searchQuery);

    snippet.addEventListener('click', e => {
      e.stopPropagation();
      card.classList.add('editing');
      autoResizeTa(ta);
      ta.focus();
    });

    const ta = document.createElement('textarea');
    ta.className = 'cue-ta';
    ta.value = cue.text;
    requestAnimationFrame(() => autoResizeTa(ta));
    ta.addEventListener('input', () => {
      if (!ta._undoPending) {
        ta._undoSnapshot = snapshotCues();
        ta._undoPending = true;
      }
      cue.text = ta.value;
      autoResizeTa(ta);
      if (i === track.qualityPanelIdx) updateQualityPanel(i);
      clearTimeout(undoTextTimer);
      setUndoTextTimer(setTimeout(() => {
        if (ta._undoPending) {
          pushUndo(ta._undoSnapshot);
          ta._undoPending = false;
          ta._undoSnapshot = null;
        }
      }, 800));
      scheduleSave();
      if (hasSearch) snippet.innerHTML = highlightText(cue.text, searchQuery);
      if (searchQuery) {
        const wasMatch = searchMatchSet.has(i);
        const nowMatch = cue.text.toLowerCase().includes(searchQuery.toLowerCase());
        if (wasMatch !== nowMatch) {
          if (nowMatch) searchMatchSet.add(i); else searchMatchSet.delete(i);
          const base = 'cue-card' + (hasSearch ? (nowMatch ? ' search-match' : ' search-dim') : '');
          card.className = base + (card.classList.contains('active') ? ' active' : '');
          updateSearchMsg();
          drawTimeline();
        }
      }
    });
    ta.addEventListener('blur', () => {
      card.classList.remove('editing');
      if (card.classList.contains('search-match')) {
        snippet.innerHTML = highlightText(cue.text, searchQuery);
      }
    });
    ta.addEventListener('click', e => e.stopPropagation());

    // Action buttons
    const actions = document.createElement('div');
    actions.className = 'cue-actions';

    const dupBtn = document.createElement('button');
    dupBtn.className = 'cue-btn';
    dupBtn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
      <rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
    </svg> Duplicate`;
    dupBtn.addEventListener('click', e => { e.stopPropagation(); duplicateCue(i, drawTimeline); });

    const mergeBtn = document.createElement('button');
    mergeBtn.className = 'cue-btn merge';
    mergeBtn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
      <polyline points="8 17 12 21 16 17"/><line x1="12" y1="3" x2="12" y2="21"/>
    </svg> Merge down`;
    const isLast = i >= cues.length - 1;
    if (isLast) {
      mergeBtn.disabled = true;
      mergeBtn.title = 'No next cue to merge with';
    } else {
      mergeBtn.title = 'Merge with next cue';
      mergeBtn.addEventListener('click', e => { e.stopPropagation(); mergeCueDown(i, drawTimeline); });
    }

    const delBtn = document.createElement('button');
    delBtn.className = 'cue-btn del';
    delBtn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
      <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
      <path d="M10 11v6M14 11v6M9 6V4h6v2"/>
    </svg> Delete`;
    delBtn.addEventListener('click', e => { e.stopPropagation(); deleteCue(i, drawTimeline); });

    actions.append(dupBtn, mergeBtn, delBtn);

    startSpan.addEventListener('click', e => { e.stopPropagation(); setCueTime(i, 'start', drawTimeline); });
    endSpan.addEventListener('click', e => { e.stopPropagation(); setCueTime(i, 'end', drawTimeline); });
    card.addEventListener('click', () => { vid.currentTime = cue.start; updateQualityPanel(i); });
    card.append(num, ts, snippet, ta, actions);
    container.appendChild(card);
  });
}

// ═══════════════════════════════════════════════════════
//  CUE MANIPULATION
// ═══════════════════════════════════════════════════════
export function addCue(drawTimeline) {
  if (!videoFileName || duration <= 0) return;
  const track = activeTrack();
  if (!track) return;

  pushUndo(snapshotCues());
  const CUE_DUR = 1;
  const vid = document.getElementById('vid');
  const start = clamp(vid.currentTime, 0, duration);
  const end = Math.min(start + CUE_DUR, duration);

  const newCue = { id: Date.now(), start, end, text: '' };
  track.cues.push(newCue);
  track.cues.sort((a, b) => a.start - b.start);

  renderCueList(drawTimeline);
  drawTimeline();
  document.getElementById('cue-count').textContent = `${track.cues.length} cues`;
  refreshSaveButtonState();
  scheduleSave();

  const newIdx = track.cues.indexOf(newCue);
  updateQualityPanel(newIdx);
  requestAnimationFrame(() => {
    const container = document.getElementById('cue-list');
    const cards = container.querySelectorAll('.cue-card');
    if (cards[newIdx]) {
      cards[newIdx].scrollIntoView({ block: 'center', behavior: 'smooth' });
      const ta = cards[newIdx].querySelector('.cue-ta');
      if (ta) ta.focus();
    }
  });
}

export function duplicateCue(idx, drawTimeline) {
  const track = activeTrack();
  if (!track) return;
  const cues = track.cues;

  pushUndo(snapshotCues());
  const src = cues[idx];
  const dur = src.end - src.start;
  const newStart = src.end;
  const newEnd   = newStart + dur;
  const newCue   = { id: Date.now(), start: newStart, end: newEnd, text: src.text };
  cues.splice(idx + 1, 0, newCue);
  if (track.qualityPanelIdx >= idx + 1) updateQualityPanel(track.qualityPanelIdx + 1);
  else if (track.qualityPanelIdx === idx) updateQualityPanel(idx);
  renderCueList(drawTimeline);
  drawTimeline();
  document.getElementById('cue-count').textContent = `${cues.length} cues`;
  refreshSaveButtonState();
  scheduleSave();
}

export function deleteCue(idx, drawTimeline) {
  const track = activeTrack();
  if (!track) return;
  const cues = track.cues;

  pushUndo(snapshotCues());
  cues.splice(idx, 1);
  if (track.activeCueIdx >= cues.length) track.activeCueIdx = -1;
  if (track.qualityPanelIdx === idx) updateQualityPanel(-1);
  else if (track.qualityPanelIdx > idx) updateQualityPanel(track.qualityPanelIdx - 1);
  renderCueList(drawTimeline);
  drawTimeline();
  document.getElementById('cue-count').textContent = `${cues.length} cues`;
  refreshSaveButtonState();
  scheduleSave();
}

export function mergeCueDown(idx, drawTimeline) {
  const track = activeTrack();
  if (!track) return;
  const cues = track.cues;
  if (idx >= cues.length - 1) return;

  pushUndo(snapshotCues());
  const a = cues[idx];
  const b = cues[idx + 1];
  a.text = a.text + '\n' + b.text;
  a.end = b.end;
  cues.splice(idx + 1, 1);
  if (track.activeCueIdx >= cues.length) track.activeCueIdx = cues.length - 1;
  if (track.qualityPanelIdx === idx || track.qualityPanelIdx === idx + 1) updateQualityPanel(idx);
  else if (track.qualityPanelIdx > idx + 1) updateQualityPanel(track.qualityPanelIdx - 1);
  renderCueList(drawTimeline);
  drawTimeline();
  document.getElementById('cue-count').textContent = `${cues.length} cues`;
  refreshSaveButtonState();
  scheduleSave();
  requestAnimationFrame(() => {
    const container = document.getElementById('cue-list');
    const cards = container.querySelectorAll('.cue-card');
    if (cards[idx]) {
      cards[idx].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      const ta = cards[idx].querySelector('.cue-ta');
      if (ta) ta.focus();
    }
  });
}

export function setCueTime(idx, part, drawTimeline) {
  const track = activeTrack();
  if (!track) return;
  const cues = track.cues;
  const cue = cues[idx];
  const current = part === 'start' ? cue.start : cue.end;
  const raw = prompt(
    part === 'start'
      ? 'Start time (HH:MM:SS.mmm or MM:SS.mmm):'
      : 'End time (HH:MM:SS.mmm or MM:SS.mmm):',
    fmtTs(current)
  );
  if (raw == null || raw.trim() === '') return;
  const val = parseTs(raw.trim());
  if (isNaN(val) || val < 0) return;
  pushUndo(snapshotCues());
  const maxT = duration > 0 ? duration : Infinity;
  if (part === 'start') {
    cue.start = clamp(val, 0, Math.min(cue.end - MIN_DUR, maxT));
  } else {
    cue.end = clamp(val, cue.start + MIN_DUR, maxT);
  }
  refreshCueTs(idx);
  updateQualityPanel(track.qualityPanelIdx);
  scheduleSave();
  drawTimeline();
}

export function refreshCueTs(idx) {
  const track = activeTrack();
  if (!track) return;
  const card = document.querySelector(`.cue-card[data-i="${idx}"]`);
  if (!card) return;
  const parts = card.querySelectorAll('.cue-ts-part');
  if (parts.length >= 2) {
    parts[0].textContent = fmtTs(track.cues[idx].start);
    parts[1].textContent = fmtTs(track.cues[idx].end);
  }
  if (idx === track.qualityPanelIdx) updateQualityPanel(idx);
}

// ═══════════════════════════════════════════════════════
//  EXTEND CUE TO NEXT
// ═══════════════════════════════════════════════════════
export function getNextCueIdx(idx) {
  const track = activeTrack();
  if (!track) return -1;
  if (idx < 0 || idx >= track.cues.length - 1) return -1;
  return idx + 1;
}

export function canExtendCueToNext(idx) {
  const track = activeTrack();
  if (!track) return false;
  const nextIdx = getNextCueIdx(idx);
  if (nextIdx < 0) return false;
  const cue = track.cues[idx];
  const nextCue = track.cues[nextIdx];
  return nextCue.start > cue.start + MIN_DUR && cue.end !== nextCue.start;
}

export function refreshExtendButtonState() {
  const btn = document.getElementById('btn-extend-next');
  if (!btn) return;
  const track = activeTrack();
  const hasSelectedCue = track && track.qualityPanelIdx >= 0 && track.qualityPanelIdx < track.cues.length;
  btn.disabled = !hasSelectedCue || !canExtendCueToNext(track.qualityPanelIdx);
}

export function extendCueToNext(idx, drawTimeline) {
  if (!canExtendCueToNext(idx)) return false;
  const track = activeTrack();
  if (!track) return false;
  const nextIdx = getNextCueIdx(idx);
  if (nextIdx < 0) return false;

  pushUndo(snapshotCues());
  track.cues[idx].end = track.cues[nextIdx].start;

  refreshCueTs(idx);
  renderCueList(drawTimeline);
  drawTimeline();
  refreshSaveButtonState();
  refreshExtendButtonState();
  scheduleSave();
  return true;
}

// ═══════════════════════════════════════════════════════
//  ACTIVE CUE TRACKING
// ═══════════════════════════════════════════════════════
export function updateActiveCue() {
  const track = activeTrack();
  if (!track) return;
  const vid = document.getElementById('vid');
  const t = vid.currentTime;
  const newIdx = track.cues.findIndex(c => t >= c.start && t < c.end);
  if (newIdx === track.activeCueIdx) return;
  track.activeCueIdx = newIdx;
  updateQualityPanel(newIdx);
  const container = document.getElementById('cue-list');
  document.querySelectorAll('.cue-card').forEach((el, i) => {
    const active = i === newIdx;
    el.classList.toggle('active', active);
    if (active) {
      const next = el.nextElementSibling;
      if (next && container) {
        const nextBottom = next.offsetTop + next.offsetHeight;
        const viewH = container.clientHeight;
        const maxScroll = container.scrollHeight - viewH;
        const targetTop = Math.min(
          el.offsetTop,
          Math.max(0, nextBottom - viewH)
        );
        const clamped = Math.max(0, Math.min(maxScroll, targetTop));
        container.scrollTo({ top: clamped, behavior: 'smooth' });
      } else {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  });
}

// ═══════════════════════════════════════════════════════
//  QUALITY PANEL
// ═══════════════════════════════════════════════════════
export function updateQualityPanel(idx) {
  const track = activeTrack();
  if (track) track.qualityPanelIdx = idx;
  refreshExtendButtonState();
  const metricsEl = document.getElementById('quality-metrics');
  if (!metricsEl) return;

  if (!track || idx < 0 || idx >= track.cues.length) {
    metricsEl.innerHTML = '<span class="quality-no-cue">No active cue</span>';
    return;
  }

  const cues = track.cues;
  const cue = cues[idx];

  const dur = cue.end - cue.start;
  const lines = cue.text.split('\n');
  const chars = cue.text.replace(/\n/g, '').length;
  const maxLineChars = Math.max(...lines.map(l => l.length));
  const cps = dur > 0 ? chars / dur : 0;

  const prevCue = idx > 0 ? cues[idx - 1] : null;
  const nextCue = idx < cues.length - 1 ? cues[idx + 1] : null;
  const gapPrev = prevCue != null ? cue.start - prevCue.end : null;
  const gapNext = nextCue != null ? nextCue.start - cue.end : null;

  const fmtGap = (g) => {
    if (g == null) return '\u2014';
    return (g >= 0 ? '+' : '') + g.toFixed(3) + 's';
  };

  metricsEl.innerHTML = '';
  metricsEl.append(
    makeQmItem('CPS',        cps.toFixed(1),              cpsStatus(cps)),
    makeQmItem('Max line',   maxLineChars + ' ch',         charsStatus(maxLineChars)),
    makeQmItem('Duration',   dur.toFixed(3) + 's',         durStatus(dur)),
    makeQmItem('Gap prev',   fmtGap(gapPrev),              gapStatus(gapPrev)),
    makeQmItem('Gap next',   fmtGap(gapNext),              gapStatus(gapNext)),
  );
}

// ═══════════════════════════════════════════════════════
//  LEFT HEADER (title + visibility toggle)
// ═══════════════════════════════════════════════════════
export function updateLeftHeader(renderAll, drawTimeline) {
  const titleEl = document.getElementById('left-hdr-title');
  const visBtn = document.getElementById('btn-track-visibility');
  const track = activeTrack();

  if (!track) {
    if (titleEl) titleEl.textContent = 'Subtitles';
    if (visBtn) visBtn.style.display = 'none';
    return;
  }

  if (titleEl) titleEl.textContent = track.label;

  if (visBtn) {
    visBtn.style.display = 'inline-flex';
    visBtn.title = track.visible ? 'Hide track' : 'Show track';
    visBtn.style.opacity = track.visible ? '1' : '0.4';
    // Replace handler
    const newBtn = visBtn.cloneNode(true);
    visBtn.replaceWith(newBtn);
    newBtn.addEventListener('click', () => {
      toggleTrackVisibility(tracks.indexOf(track));
      renderAll();
      drawTimeline();
    });
  }
}

// ═══════════════════════════════════════════════════════
//  BUTTON STATE
// ═══════════════════════════════════════════════════════
export function refreshAddCueButtonState() {
  const canAddCue = !!videoFileName && duration > 0;
  const btn = document.getElementById('btn-add-cue');
  if (!btn) return;
  btn.disabled = !canAddCue;
  btn.title = canAddCue
    ? 'Add new cue at playhead (1s)'
    : 'Open a video first to add cues';
}
