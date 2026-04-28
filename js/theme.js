// js/theme.js
import { timelinePaletteDark, timelinePaletteLight, setTimelinePalette } from './state.js';

export function getPreferredTheme() {
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) return 'light';
  return 'dark';
}

export function applyTheme(theme, drawTimeline, skipDraw) {
  document.documentElement.setAttribute('data-theme', theme);
  setTimelinePalette(theme === 'light' ? timelinePaletteLight : timelinePaletteDark);
  const icon = document.getElementById('theme-icon');
  if (icon) icon.textContent = theme === 'light' ? '\u2600' : '\uD83C\uDF19';
  if (!skipDraw && drawTimeline) drawTimeline();
}

export function initTheme(drawTimeline) {
  applyTheme(getPreferredTheme(), drawTimeline, true);

  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = (e) => applyTheme(e.matches ? 'light' : 'dark', drawTimeline);
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
    else if (typeof mq.addListener === 'function') mq.addListener(onChange);
  }

  const themeToggleEl = document.getElementById('theme-toggle');
  if (themeToggleEl) {
    themeToggleEl.addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      applyTheme(next, drawTimeline);
    });
  }
}
