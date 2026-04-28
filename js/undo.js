// js/undo.js
import { activeTrack, UNDO_LIMIT } from './state.js';

export let undoTextTimer = null;
export function setUndoTextTimer(v) { undoTextTimer = v; }

export function snapshotCues() {
  const track = activeTrack();
  if (!track) return [];
  return track.cues.map(c => ({ ...c }));
}

export function pushUndo(snapshot) {
  const track = activeTrack();
  if (!track) return;
  track.undoStack.push(snapshot);
  if (track.undoStack.length > UNDO_LIMIT) track.undoStack.shift();
  refreshUndoButtonState();
}

export function applyUndo(callbacks) {
  const track = activeTrack();
  if (!track || !track.undoStack.length) return;
  track.cues = track.undoStack.pop();
  if (track.activeCueIdx >= track.cues.length) track.activeCueIdx = -1;
  if (track.qualityPanelIdx >= track.cues.length) track.qualityPanelIdx = -1;
  refreshUndoButtonState();
  if (callbacks) callbacks();
}

export function clearUndoStack() {
  const track = activeTrack();
  if (!track) return;
  track.undoStack = [];
  refreshUndoButtonState();
}

export function refreshUndoButtonState() {
  const btn = document.getElementById('btn-undo');
  const track = activeTrack();
  if (btn) btn.disabled = !track || track.undoStack.length === 0;
}
