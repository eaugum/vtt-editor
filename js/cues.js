export function parseTs(s) {
  const p = s.trim().split(':');
  if (p.length === 3) return +p[0] * 3600 + +p[1] * 60 + parseFloat(p[2]);
  if (p.length === 2) return +p[0] * 60 + parseFloat(p[1]);
  return 0;
}

export function fmtTs(sec) {
  sec = Math.max(0, sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = (sec % 60).toFixed(3).padStart(6, '0');
  return `${p2(h)}:${p2(m)}:${s}`;
}

export function fmtShort(sec) {
  sec = Math.max(0, sec);
  return `${p2(Math.floor(sec / 60))}:${(sec % 60).toFixed(1).padStart(4, '0')}`;
}

export function p2(n) { return String(n).padStart(2, '0'); }

export function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

export function parseVTT(text) {
  if (!text || typeof text !== 'string') return [];
  text = text.replace(/\uFEFF/g, '').replace(/\r\n/g, '\n');
  const out = [];
  let id = 0;
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.trim().split('\n');
    const ci = lines.findIndex(l => l.includes('-->'));
    if (ci === -1) continue;
    const arrow = lines[ci];
    const ai = arrow.indexOf('-->');
    const start = parseTs(arrow.slice(0, ai));
    const end = parseTs(arrow.slice(ai + 3));
    const txt = lines.slice(ci + 1).join('\n').trim();
    if (txt) out.push({ id: id++, start, end, text: txt });
  }
  return out.sort((a, b) => a.start - b.start);
}

export function serializeVTT(cues) {
  let s = 'WEBVTT\n';
  for (const c of cues) s += `\n${fmtTs(c.start)} --> ${fmtTs(c.end)}\n${c.text}\n`;
  return s;
}
