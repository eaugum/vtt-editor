// js/overlay.js
import { tracks, activeTrackIdx, subFontScale } from './state.js';

const vid = document.getElementById('vid');

function hexToRgba(hex, alpha) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

export function updateSubtitle() {
  const container = document.getElementById('sub-overlay');
  const t = vid.currentTime;
  const visibleTracks = tracks.filter(tr => tr.visible);

  if (visibleTracks.length === 0) {
    container.innerHTML = '';
    return;
  }

  // Single visible track + only 1 track total: legacy look (no color coding)
  if (visibleTracks.length === 1 && tracks.length === 1) {
    const c = visibleTracks[0].cues.find(c => t >= c.start && t < c.end);
    container.innerHTML = '';
    const el = document.getElementById('sub-text') || document.createElement('span');
    el.id = 'sub-text';
    el.textContent = c ? c.text : '';
    el.style.borderLeft = '';
    el.style.background = '';
    container.appendChild(el);
    return;
  }

  // Multi-track: stack subtitles, active track at bottom
  container.innerHTML = '';
  const ordered = [];

  for (let i = 0; i < visibleTracks.length; i++) {
    const tr = visibleTracks[i];
    const isActive = tracks.indexOf(tr) === activeTrackIdx;
    const c = tr.cues.find(c => t >= c.start && t < c.end);
    if (c) ordered.push({ track: tr, cue: c, isActive });
  }

  // Sort: reference tracks on top, active last (bottom)
  ordered.sort((a, b) => (a.isActive ? 1 : 0) - (b.isActive ? 1 : 0));

  for (const { track, cue, isActive } of ordered) {
    const el = document.createElement('div');
    el.className = 'sub-track-line';
    el.style.display = 'inline-block';
    el.style.padding = '4px 13px';
    el.style.borderRadius = '4px';
    el.style.whiteSpace = 'pre-wrap';
    el.style.maxWidth = '90%';
    el.style.textShadow = '0 1px 3px rgba(0,0,0,0.6)';
    el.style.color = '#fff';
    el.style.marginBottom = '4px';

    // Color coding
    const color = track.color;
    el.style.background = hexToRgba(color, 0.7);
    el.style.borderLeft = `3px solid ${color}`;

    if (!isActive) {
      el.style.fontSize = '0.85em';
      el.style.opacity = '0.85';
    }

    // Label tag
    const label = document.createElement('span');
    label.style.fontSize = '9px';
    label.style.fontWeight = '700';
    label.style.textTransform = 'uppercase';
    label.style.letterSpacing = '0.5px';
    label.style.background = color;
    label.style.color = '#fff';
    label.style.padding = '1px 4px';
    label.style.borderRadius = '2px';
    label.style.marginRight = '6px';
    label.style.verticalAlign = 'middle';
    label.textContent = track.label.slice(0, 12);

    el.appendChild(label);
    el.appendChild(document.createTextNode(cue.text));
    container.appendChild(el);
  }
}

export function updateSubtitleSize() {
  document.getElementById('font-scale-disp').textContent = Math.round(subFontScale * 100) + '%';
  const h = vid.clientHeight;
  if (!h) return;
  const base = Math.max(11, Math.round(h * 0.042));
  const size = Math.max(8, Math.round(base * subFontScale));
  const container = document.getElementById('sub-overlay');
  container.style.fontSize = size + 'px';
}
