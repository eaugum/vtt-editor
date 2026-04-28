// js/timeline.js
import {
  tracks, activeTrackIdx, activeTrack, duration,
  waveformPeaks, waveformLoading,
  tlZoom, tlScrollT, setTlZoom, setTlScrollT,
  PAD, EDGE_ZONE, SNAP_PX, MIN_DUR,
  TL_ZOOM_MIN, TL_ZOOM_MAX,
  BASE_CH, BASE_RH, BASE_TY, BASE_TH, BASE_WGP, BASE_WH,
  timelineLayout, timelinePalette, dragState, setDragState
} from './state.js';
import { fmtShort, clamp } from './cues.js';
import { snapshotCues, pushUndo } from './undo.js';
import { setActiveTrack } from './tracks.js';

const canvas = document.getElementById('tl-canvas');
const ctx = canvas.getContext('2d');
const vid = document.getElementById('vid');

// ── Private helpers ──────────────────────────────────────

function hexToRgba(hex, alpha) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function rrect(x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function wrapLine(ctxRef, text, maxWidth) {
  const t = text.trim();
  if (!t) return ['', ''];
  if (ctxRef.measureText(t).width <= maxWidth) return [t, ''];
  const words = t.split(/\s+/);
  let line = '';
  let i = 0;
  for (; i < words.length; i++) {
    const next = line ? (line + ' ' + words[i]) : words[i];
    if (ctxRef.measureText(next).width > maxWidth) break;
    line = next;
  }
  if (!line) {
    let cut = t;
    while (cut.length > 1 && ctxRef.measureText(cut + '\u2026').width > maxWidth) cut = cut.slice(0, -1);
    return [cut + '\u2026', ''];
  }
  const rest = words.slice(i).join(' ');
  return [line, rest];
}

// ── Exported coordinate helpers ──────────────────────────

export function canvasW() {
  return Math.max(900, document.getElementById('tl-scroll').clientWidth);
}

export function visibleDuration() {
  return duration > 0 ? duration / tlZoom : duration;
}

export function centerViewOnPlayhead() {
  const vd = visibleDuration();
  setTlScrollT(clamp(vid.currentTime - vd / 2, 0, Math.max(0, duration - vd)));
}

export function t2x(t) {
  const W = canvas.width;
  const vd = visibleDuration();
  return PAD + ((t - tlScrollT) / vd) * (W - PAD * 2);
}

export function x2t(x) {
  const W = canvas.width;
  const vd = visibleDuration();
  return clamp(tlScrollT + (x - PAD) / (W - PAD * 2) * vd, 0, duration);
}

// ── Main drawing function ────────────────────────────────

export function drawTimeline() {
  const W = canvasW();
  const scrollEl = document.getElementById('tl-scroll');
  const containerH = Math.max(BASE_CH, scrollEl ? scrollEl.clientHeight : BASE_CH);
  if (canvas.width !== W || canvas.height !== containerH) {
    canvas.width = W;
    canvas.height = containerH;
  }
  const scale = containerH / BASE_CH;
  const L = timelineLayout;
  L.CH = containerH;
  L.RH = Math.round(BASE_RH * scale);
  L.TY = Math.round(BASE_TY * scale);
  L.TH = Math.round(BASE_TH * scale);
  L.WY = L.TY + L.TH + Math.round(BASE_WGP * scale);
  L.WH = Math.round(BASE_WH * scale);
  L.scale = scale;

  const P = timelinePalette;
  ctx.clearRect(0, 0, W, L.CH);
  ctx.fillStyle = P.bg;
  ctx.fillRect(0, 0, W, L.CH);

  if (!duration) {
    ctx.fillStyle = P.placeholder;
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Open a video to enable the timeline', W / 2, L.CH / 2 + 5);
    document.getElementById('tl-zoom-out').disabled = true;
    document.getElementById('tl-zoom-in').disabled = true;
    return;
  }

  const vd = visibleDuration();
  if (vid.currentTime < tlScrollT || vid.currentTime > tlScrollT + vd - 0.001) {
    centerViewOnPlayhead();
  }

  // ── Ruler ticks ──
  const rawInterval = vd / Math.max(1, Math.floor((W - PAD * 2) / 75));
  const steps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const interval = steps.find(s => s >= rawInterval) || 600;
  const firstTick = Math.ceil(tlScrollT / interval) * interval;
  ctx.font = '9.5px monospace';
  ctx.textAlign = 'center';
  for (let t = firstTick; t <= tlScrollT + vd + 0.001; t += interval) {
    const tt = Math.min(t, duration);
    const x = t2x(tt);
    if (x < PAD - 1 || x > W - PAD + 1) continue;
    ctx.strokeStyle = P.ruler;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, L.RH); ctx.lineTo(x, L.CH); ctx.stroke();
    ctx.fillStyle = P.rulerText;
    ctx.fillText(fmtShort(tt), x, L.RH - 4);
    if (tt >= duration) break;
  }

  // ── Waveform ──
  if (waveformLoading) {
    ctx.fillStyle = P.waveformLoading;
    ctx.fillRect(PAD, L.WY, W - PAD * 2, L.WH);
    ctx.fillStyle = P.rulerText;
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Loading waveform\u2026', W / 2, L.WY + L.WH / 2 + 4);
  } else if (waveformPeaks) {
    ctx.fillStyle = P.waveformBg;
    ctx.fillRect(PAD, L.WY, W - PAD * 2, L.WH);
    const drawW = W - PAD * 2;
    const mid = L.WY + L.WH / 2;
    const numPeaks = waveformPeaks.length;
    const at = activeTrack();
    const activeCues = at ? at.cues : [];
    const activeCueIdx = at ? at.activeCueIdx : -1;
    for (let px = 0; px < drawW; px++) {
      const t0 = tlScrollT + (px / drawW) * vd;
      const t1 = tlScrollT + ((px + 1) / drawW) * vd;
      const i0 = Math.floor((t0 / duration) * numPeaks);
      const i1 = Math.ceil((t1 / duration) * numPeaks);
      let peak = 0;
      for (let i = i0; i < i1 && i < numPeaks; i++) {
        if (waveformPeaks[i] > peak) peak = waveformPeaks[i];
      }
      const barH = Math.max(1, peak * L.WH * 0.92);
      const tMid = (t0 + t1) / 2;
      const isInActiveCue = activeCueIdx >= 0 &&
        tMid >= activeCues[activeCueIdx]?.start && tMid < activeCues[activeCueIdx]?.end;
      ctx.fillStyle = isInActiveCue ? P.cueBarActive : P.cueBar;
      ctx.fillRect(PAD + px, mid - barH / 2, 1, barH);
    }
    // Overlay cue regions from all visible tracks with track-colored fill
    const visibleTracks = tracks.filter(tr => tr.visible);
    for (const tr of visibleTracks) {
      const globalIdx = tracks.indexOf(tr);
      const isActive = globalIdx === activeTrackIdx;
      const overlayColor = isActive ? P.cueOverlay : hexToRgba(tr.color, 0.12);
      ctx.fillStyle = overlayColor;
      for (const c of tr.cues) {
        ctx.fillRect(t2x(c.start), L.WY, t2x(c.end) - t2x(c.start), L.WH);
      }
    }
    ctx.strokeStyle = P.waveformBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(PAD, L.WY, W - PAD * 2, L.WH);
  } else {
    ctx.fillStyle = P.waveformBg;
    ctx.fillRect(PAD, L.WY, W - PAD * 2, L.WH);
    ctx.fillStyle = P.placeholder;
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Waveform loads when you open a video file', W / 2, L.WY + L.WH / 2 + 4);
  }

  // ── Cue track background ──
  ctx.fillStyle = P.bg3;
  ctx.fillRect(PAD, L.TY, W - PAD * 2, L.TH);

  // ── Multi-lane cue blocks ──
  const visibleTracks = tracks.filter(tr => tr.visible);
  const laneCount = Math.max(1, visibleTracks.length);
  const laneH = L.TH / laneCount;

  for (let li = 0; li < visibleTracks.length; li++) {
    const tr = visibleTracks[li];
    const globalIdx = tracks.indexOf(tr);
    const isActive = globalIdx === activeTrackIdx;
    const laneY = L.TY + li * laneH;

    // Lane separator line
    if (li > 0) {
      ctx.strokeStyle = P.ruler;
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(PAD, laneY);
      ctx.lineTo(W - PAD, laneY);
      ctx.stroke();
    }

    // Lane label: color dot + abbreviated track name
    ctx.save();
    ctx.beginPath();
    ctx.rect(PAD, laneY, W - PAD * 2, laneH);
    ctx.clip();
    const dotR = Math.min(4, laneH / 4);
    const labelY = laneY + laneH / 2;
    ctx.fillStyle = tr.color;
    ctx.beginPath();
    ctx.arc(PAD + 8, labelY, dotR, 0, Math.PI * 2);
    ctx.fill();
    if (laneH > 12) {
      ctx.fillStyle = P.rulerText;
      ctx.font = '8px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(tr.label.slice(0, 6), PAD + 8 + dotR + 3, labelY + 3);
    }
    ctx.restore();

    // Draw cue blocks for this lane
    if (!isActive) {
      ctx.save();
      ctx.globalAlpha = 0.4;
    }

    const cues = tr.cues;
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      const x1 = t2x(c.start);
      const x2 = t2x(c.end);
      const bw = Math.max(x2 - x1, 3);
      const dragging = isActive && dragState && dragState.idx === i;
      const active = isActive && i === tr.activeCueIdx;
      const searchHit = isActive && tr.searchQuery && tr.searchMatchSet.has(i);

      if (isActive) {
        ctx.fillStyle = dragging ? P.cueBlockDrag : active ? P.cueBlockActive : searchHit ? P.cueBlockSearch : P.cueBlock;
        ctx.strokeStyle = dragging ? P.cueStrokeDrag : active ? P.cueStrokeActive : searchHit ? P.cueStrokeSearch : P.cueStroke;
      } else {
        ctx.fillStyle = hexToRgba(tr.color, 0.5);
        ctx.strokeStyle = tr.color;
      }
      ctx.lineWidth = 1.5;
      rrect(x1, laneY, bw, laneH, Math.max(1, 5 * L.scale));
      ctx.fill();
      ctx.stroke();

      // Text inside cue blocks (only if enough room)
      if (bw > 40 && laneH > 18) {
        ctx.save();
        const padX = 12;
        const clipW = Math.max(0, bw - padX * 2);
        ctx.beginPath(); ctx.rect(x1 + padX, laneY + 1, clipW, laneH - 2); ctx.clip();
        ctx.fillStyle = isActive && (active || dragging) ? P.cueTextActive : isActive ? P.cueText : '#ffffff';
        ctx.font = '11px -apple-system, sans-serif';
        ctx.textAlign = 'left';
        const rawText = c.text.replace(/\n/g, ' ').trim();
        const textX = x1 + padX + 2;
        const textMaxW = Math.max(0, clipW - 2);
        const lineH = 13;
        const topPadY = Math.max(6, Math.round(6 * L.scale));
        const timeReserved = Math.max(14, Math.round(14 * L.scale));
        const availH = Math.max(0, (laneH - 2) - topPadY - timeReserved);
        const maxLines = availH >= 2 * lineH ? Math.floor(availH / lineH) : 1;
        let y = laneY + topPadY + 10;
        let rest = rawText;
        for (let ln = 0; ln < maxLines && rest; ln++) {
          let line;
          [line, rest] = wrapLine(ctx, rest, textMaxW);
          if (!line) break;
          if (ln === maxLines - 1 && rest) {
            while (line.length > 1 && ctx.measureText(line + '\u2026').width > textMaxW) line = line.slice(0, -1);
            line = line + '\u2026';
            rest = '';
          }
          ctx.fillText(line, textX, y);
          y += lineH;
        }
        ctx.fillStyle = isActive && (active || dragging) ? P.cueTimeActive : isActive ? P.cueTime : '#ffffff';
        ctx.font = '10px monospace';
        const tsY = laneY + laneH - 5 * L.scale;
        if (bw > 100) {
          ctx.textAlign = 'left';
          ctx.fillText(fmtShort(c.start), x1 + padX + 1, tsY);
          ctx.textAlign = 'right';
          ctx.fillText(fmtShort(c.end), x2 - padX - 1, tsY);
        } else {
          ctx.textAlign = 'left';
          ctx.fillText(fmtShort(c.start), x1 + padX + 1, tsY);
        }
        ctx.restore();
      }

      // Grip handles (active track only)
      if (isActive && bw > 16) {
        ctx.fillStyle = P.cueGrip;
        const midY = laneY + laneH / 2, gH = 14 * L.scale;
        ctx.fillRect(x1 + 4, midY - gH / 2, 2, gH);
        ctx.fillRect(x1 + 7, midY - gH / 2, 2, gH);
        ctx.fillRect(x2 - 6, midY - gH / 2, 2, gH);
        ctx.fillRect(x2 - 9, midY - gH / 2, 2, gH);
      }
    }

    if (!isActive) {
      ctx.restore();
    }
  }

  // ── Edge barriers ──
  ctx.fillStyle = P.bg;
  ctx.fillRect(0, 0, PAD, L.CH);
  ctx.fillRect(W - PAD, 0, PAD, L.CH);

  // ── Playhead ──
  const px = t2x(vid.currentTime);
  ctx.save();
  ctx.strokeStyle = P.playhead;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, L.CH); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = P.playhead;
  ctx.beginPath();
  ctx.moveTo(px - 5, 0); ctx.lineTo(px + 5, 0); ctx.lineTo(px, 9);
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

// ── Hit testing (multi-track) ────────────────────────────

export function hitTest(x, y) {
  const L = timelineLayout;
  if (y >= L.TY && y <= L.TY + L.TH) {
    const visibleTracks = tracks.filter(tr => tr.visible);
    const laneCount = Math.max(1, visibleTracks.length);
    const laneH = L.TH / laneCount;

    for (let li = 0; li < visibleTracks.length; li++) {
      const laneY = L.TY + li * laneH;
      if (y < laneY || y > laneY + laneH) continue;
      const tr = visibleTracks[li];
      const globalIdx = tracks.indexOf(tr);
      const cues = tr.cues;
      for (let i = cues.length - 1; i >= 0; i--) {
        const x1 = t2x(cues[i].start);
        const x2 = t2x(cues[i].end);
        if (x < x1 - 3 || x > x2 + 3) continue;
        const bw = x2 - x1;
        const edge = Math.min(EDGE_ZONE, bw / 3);
        if (x <= x1 + edge) return { trackIdx: globalIdx, idx: i, mode: 'start' };
        if (x >= x2 - edge) return { trackIdx: globalIdx, idx: i, mode: 'end' };
        return { trackIdx: globalIdx, idx: i, mode: 'move' };
      }
      // Clicked in lane but not on a cue
      return { trackIdx: globalIdx, idx: -1, mode: null };
    }
  }
  return { trackIdx: -1, idx: -1, mode: null };
}

// ── Cursor helper ────────────────────────────────────────

export function cursorFor(mode) {
  if (mode === 'move') return 'grab';
  if (mode === 'start') return 'w-resize';
  if (mode === 'end') return 'e-resize';
  return 'crosshair';
}

// ── Mouse interaction ────────────────────────────────────

export function initTimelineInteraction(renderAll, refreshCueTs, updateQualityPanel) {
  canvas.addEventListener('mousedown', e => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const { trackIdx, idx, mode } = hitTest(x, y);

    if (idx >= 0) {
      if (trackIdx !== activeTrackIdx) {
        // Clicked on a reference track cue -> switch to that track
        setActiveTrack(trackIdx);
        renderAll();
        return;
      }
      // Active track: start drag
      const cues = activeTrack().cues;
      setDragState({
        idx, mode, startX: x,
        origStart: cues[idx].start, origEnd: cues[idx].end,
        undoSnapshot: snapshotCues()
      });
      canvas.style.cursor = mode === 'move' ? 'grabbing' : cursorFor(mode);
    } else if (duration) {
      vid.currentTime = x2t(x);
    }
  });

  canvas.addEventListener('mousemove', e => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;

    if (dragState) {
      dragState._lastX = x;
      const at = activeTrack();
      if (!at) return;
      const cues = at.cues;
      const idx = dragState.idx;
      const c = cues[idx];
      const prev = idx > 0 ? cues[idx - 1] : null;
      const next = idx < cues.length - 1 ? cues[idx + 1] : null;
      const vd = visibleDuration();
      const dt = ((x - dragState.startX) / (canvas.width - PAD * 2)) * vd;
      const snapT = SNAP_PX * vd / (canvas.width - PAD * 2);
      const ph = vid.currentTime;

      if (dragState.mode === 'move') {
        const dur = dragState.origEnd - dragState.origStart;
        let ns = dragState.origStart + dt;
        ns = clamp(ns, 0, duration - dur);
        let ne = ns + dur;
        const dS = Math.abs(ns - ph), dE = Math.abs(ne - ph);
        if (dS < snapT && dS <= dE) { ns = ph; ne = ns + dur; }
        else if (dE < snapT) { ne = ph; ns = ne - dur; }
        c.start = ns; c.end = ne;

      } else if (dragState.mode === 'start') {
        let ns = dragState.origStart + dt;
        if (prev) ns = Math.max(ns, prev.end);
        ns = Math.min(ns, c.end - MIN_DUR);
        ns = clamp(ns, 0, duration);
        if (prev && Math.abs(ns - prev.end) < snapT) ns = prev.end;
        else if (Math.abs(ns - ph) < snapT) ns = ph;
        c.start = ns;

      } else if (dragState.mode === 'end') {
        let ne = dragState.origEnd + dt;
        if (next) ne = Math.min(ne, next.start);
        ne = Math.max(ne, c.start + MIN_DUR);
        ne = clamp(ne, 0, duration);
        if (next && Math.abs(ne - next.start) < snapT) ne = next.start;
        else if (Math.abs(ne - ph) < snapT) ne = ph;
        c.end = ne;
      }

      refreshCueTs(idx);
      drawTimeline();
    } else {
      const { trackIdx: hTrack, mode: hMode } = hitTest(x, y);
      // Only show resize/grab cursors for the active track
      if (hTrack === activeTrackIdx) {
        canvas.style.cursor = cursorFor(hMode);
      } else if (hTrack >= 0) {
        canvas.style.cursor = 'pointer';
      } else {
        canvas.style.cursor = 'crosshair';
      }
    }
  });

  canvas.addEventListener('mouseup', e => {
    if (dragState) {
      const r = canvas.getBoundingClientRect();
      const movedPx = Math.abs((e.clientX - r.left) - dragState.startX);
      const at = activeTrack();
      if (movedPx < 4) {
        if (at) vid.currentTime = at.cues[dragState.idx].start;
        updateQualityPanel(dragState.idx);
      } else {
        pushUndo(dragState.undoSnapshot);
        if (at) at.cues.sort((a, b) => a.start - b.start);
        renderAll();
      }
      setDragState(null);
      canvas.style.cursor = 'crosshair';
    }
  });

  canvas.addEventListener('mouseleave', () => {
    if (dragState) {
      const movedPx = Math.abs(dragState._lastX !== undefined ? dragState._lastX - dragState.startX : 0);
      if (movedPx >= 4 && dragState.undoSnapshot) pushUndo(dragState.undoSnapshot);
      setDragState(null);
    }
  });

  canvas.addEventListener('dblclick', e => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const { trackIdx, idx } = hitTest(x, y);
    if (idx < 0) return;
    // Only handle double-click on active track
    if (trackIdx !== activeTrackIdx) {
      setActiveTrack(trackIdx);
      renderAll();
      return;
    }
    e.preventDefault();
    const at = activeTrack();
    if (!at) return;
    vid.currentTime = at.cues[idx].start;
    updateQualityPanel(idx);
    // Extend cue to next: find the next cue's start in active track
    const cues = at.cues;
    if (idx < cues.length - 1) {
      const snap = snapshotCues();
      cues[idx].end = cues[idx + 1].start;
      pushUndo(snap);
      renderAll();
    }
  });
}

// ── Zoom interaction ─────────────────────────────────────

export function initTimelineZoom(drawTimelineFn) {
  // tick is whatever the caller wants to run on horizontal scroll (usually full renderAll)
  const tick = drawTimelineFn;

  function applyTimelineZoom(factor) {
    if (!duration) return;
    const tAtCenter = tlScrollT + visibleDuration() / 2;
    setTlZoom(clamp(tlZoom * factor, TL_ZOOM_MIN, TL_ZOOM_MAX));
    const vd = visibleDuration();
    setTlScrollT(clamp(tAtCenter - vd / 2, 0, Math.max(0, duration - vd)));
    const zoomEl = document.getElementById('tl-zoom-label');
    if (zoomEl) zoomEl.textContent = Math.round(tlZoom) + '\u00d7';
    document.getElementById('tl-zoom-out').disabled = tlZoom <= TL_ZOOM_MIN;
    document.getElementById('tl-zoom-in').disabled = tlZoom >= TL_ZOOM_MAX;
    drawTimeline();
  }

  document.getElementById('tl-area').addEventListener('wheel', e => {
    e.preventDefault();
    if (!duration) return;
    const W = canvas.width;
    const drawW = W - PAD * 2;
    const vd = visibleDuration();

    if (e.deltaX !== 0) {
      const dt = (e.deltaX / drawW) * vd * 0.4;
      vid.currentTime = clamp(vid.currentTime + dt, 0, duration);
      centerViewOnPlayhead();
      tick();
    }
    if (e.deltaY !== 0) {
      const r = canvas.getBoundingClientRect();
      const mouseX = e.clientX - r.left;
      const tAtMouse = x2t(mouseX);
      const factor = 1 - e.deltaY * 0.002;
      setTlZoom(clamp(tlZoom * factor, TL_ZOOM_MIN, TL_ZOOM_MAX));
      const vdNew = visibleDuration();
      setTlScrollT(clamp(tAtMouse - ((mouseX - PAD) / drawW) * vdNew, 0, Math.max(0, duration - vdNew)));
      const zoomEl = document.getElementById('tl-zoom-label');
      if (zoomEl) zoomEl.textContent = Math.round(tlZoom) + '\u00d7';
      document.getElementById('tl-zoom-out').disabled = tlZoom <= TL_ZOOM_MIN;
      document.getElementById('tl-zoom-in').disabled = tlZoom >= TL_ZOOM_MAX;
      drawTimeline();
    }
  }, { passive: false });

  document.getElementById('tl-zoom-out').addEventListener('click', () => applyTimelineZoom(1 / 1.25));
  document.getElementById('tl-zoom-in').addEventListener('click', () => applyTimelineZoom(1.25));
  document.getElementById('tl-zoom-label').addEventListener('click', () => {
    if (!duration) return;
    setTlZoom(1);
    setTlScrollT(0);
    document.getElementById('tl-zoom-label').textContent = '1\u00d7';
    document.getElementById('tl-zoom-out').disabled = true;
    document.getElementById('tl-zoom-in').disabled = false;
    drawTimeline();
  });
}
