// js/translate.js — translate the active track's cues into another language
import { activeTrack } from './state.js';
import {
  txOpenProgressModal, txCloseProgressModal,
  txStartTimer, txStopTimer, txClearLog, txLog,
  txOpenErrorModal, txOpenPreviewModal,
  txLoadApiKey, txSaveApiKey,
} from './transcribe.js';

const LANG_CODES = {
  English: 'EN', Norwegian: 'NO', Swedish: 'SV', Danish: 'DA', Finnish: 'FI',
  German: 'DE', French: 'FR', Spanish: 'ES', Portuguese: 'PT', Italian: 'IT',
  Dutch: 'NL', Polish: 'PL', Russian: 'RU', Japanese: 'JA', Korean: 'KO',
  Chinese: 'ZH', Arabic: 'AR',
};

export function updateTranslateUI() {
  const track = activeTrack();
  const hasCues = !!track && track.cues.length > 0;
  const btn = document.getElementById('btn-translate');
  if (btn) btn.style.display = hasCues ? 'inline-flex' : 'none';
}

function trOpenModal() {
  const inp = document.getElementById('tr-apikey-input');
  if (inp && !inp.value) inp.value = txLoadApiKey();
  document.getElementById('translate-modal').classList.remove('hidden');
}
function trCloseModal() {
  document.getElementById('translate-modal').classList.add('hidden');
}

// Extract a source-language hint from an AI track label like "AI — norwegian".
function sourceHintFromTrack(track) {
  if (!track || !track.label) return null;
  const m = /^AI\s*[—-]\s*(.+)$/.exec(track.label.trim());
  return m ? m[1].trim() : null;
}

async function trStartTranslation() {
  const track = activeTrack();
  if (!track || track.cues.length === 0) return;

  const langSel = document.getElementById('tr-lang-select');
  const targetLanguage = langSel ? langSel.value : 'English';

  const apikeyInput = document.getElementById('tr-apikey-input');
  const clientKey = apikeyInput ? apikeyInput.value.trim() : '';
  txSaveApiKey(clientKey);

  trCloseModal();
  txClearLog();
  txOpenProgressModal();
  txStartTimer();

  const cues = track.cues.map(c => ({ start: c.start, end: c.end, text: c.text }));
  txLog(`Translating ${cues.length} cue${cues.length === 1 ? '' : 's'} to ${targetLanguage}…`);

  const slowTimer = setTimeout(
    () => txLog('Still working — large subtitle sets are translated in batches…'),
    8000
  );

  try {
    const resp = await fetch('/api/translate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cues,
        targetLanguage,
        sourceLanguageHint: sourceHintFromTrack(track),
        clientKey,
      }),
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
    const translations = data.translations || [];
    const translatedCues = cues.map((c, i) => ({
      start: c.start,
      end: c.end,
      text: translations[i] != null ? translations[i] : c.text,
    }));

    txStopTimer();
    txCloseProgressModal();

    const label = `${LANG_CODES[targetLanguage] || targetLanguage} (translated)`;
    txOpenPreviewModal(translatedCues, data.usage || null, label);
  } catch (err) {
    clearTimeout(slowTimer);
    txStopTimer();
    txCloseProgressModal();
    txOpenErrorModal(err.message || 'Network error — could not reach the translation service.');
  }
}

export function initTranslateUI() {
  const apikeyInput = document.getElementById('tr-apikey-input');
  const apikeyToggle = document.getElementById('tr-apikey-toggle');
  if (apikeyInput) apikeyInput.value = txLoadApiKey();
  if (apikeyToggle) {
    apikeyToggle.addEventListener('click', () => {
      const isPassword = apikeyInput.type === 'password';
      apikeyInput.type = isPassword ? 'text' : 'password';
      apikeyToggle.textContent = isPassword ? '🙈' : '👁';
    });
  }

  const btn = document.getElementById('btn-translate');
  if (btn) btn.addEventListener('click', trOpenModal);

  const go = document.getElementById('tr-translate');
  if (go) go.addEventListener('click', trStartTranslation);
  const cancel = document.getElementById('tr-cancel');
  if (cancel) cancel.addEventListener('click', trCloseModal);

  const modal = document.getElementById('translate-modal');
  if (modal) modal.addEventListener('click', function (e) {
    if (e.target === this) trCloseModal();
  });

  updateTranslateUI();
}
