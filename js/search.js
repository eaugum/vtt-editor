// js/search.js
import { activeTrack } from './state.js';
import { escapeHtml } from './cues.js';

export function getSearchMatches() {
  const track = activeTrack();
  if (!track || !track.searchQuery) return new Set();
  const q = track.searchQuery.toLowerCase();
  const matches = new Set();
  track.cues.forEach((c, i) => { if (c.text.toLowerCase().includes(q)) matches.add(i); });
  return matches;
}

export function updateSearch(renderCueList, drawTimeline) {
  const track = activeTrack();
  if (!track) return;
  track.searchMatchSet = getSearchMatches();
  updateSearchMsg();
  renderCueList();
  drawTimeline();
}

export function highlightText(text, query) {
  if (!query) return escapeHtml(text);
  const q = query.toLowerCase();
  let result = '';
  let rest = text;
  while (rest.length > 0) {
    const idx = rest.toLowerCase().indexOf(q);
    if (idx === -1) { result += escapeHtml(rest); break; }
    result += escapeHtml(rest.slice(0, idx));
    result += '<mark>' + escapeHtml(rest.slice(idx, idx + q.length)) + '</mark>';
    rest = rest.slice(idx + q.length);
  }
  return result;
}

export function updateSearchMsg() {
  const el = document.getElementById('search-msg');
  if (!el) return;
  const track = activeTrack();
  if (!track || !track.searchQuery) { el.textContent = ''; return; }
  const n = track.searchMatchSet.size;
  if (n === 0) { el.textContent = 'No matches'; }
  else { el.textContent = n + (n === 1 ? ' match' : ' matches'); }
}

export function syncSearchUI() {
  const track = activeTrack();
  const searchInput = document.getElementById('search-input');
  const searchClear = document.getElementById('search-clear');
  if (searchInput) searchInput.value = track ? track.searchQuery : '';
  if (searchClear) searchClear.classList.toggle('visible', !!(track && track.searchQuery));
  updateSearchMsg();
}

export function initSearch(renderCueList, drawTimeline) {
  const input = document.getElementById('search-input');
  const clearBtn = document.getElementById('search-clear');
  if (!input || !clearBtn) return;

  function applyQuery(q) {
    const track = activeTrack();
    if (!track) return;
    track.searchQuery = q.trim();
    clearBtn.classList.toggle('visible', track.searchQuery.length > 0);
    track.searchMatchSet = getSearchMatches();
    updateSearchMsg();
    renderCueList();
    drawTimeline();
  }

  input.addEventListener('input', () => applyQuery(input.value));
  input.addEventListener('search', () => applyQuery(input.value));
  clearBtn.addEventListener('click', () => {
    input.value = '';
    applyQuery('');
    input.focus();
  });
}
