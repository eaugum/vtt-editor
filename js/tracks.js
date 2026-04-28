// js/tracks.js
import {
  tracks, activeTrackIdx, setActiveTrackIdx,
  MAX_TRACKS, nextTrackColor
} from './state.js';

export function createTrack({ label, cues = [], fileHandle = null, fileHandleFromPicker = false } = {}) {
  if (tracks.length >= MAX_TRACKS) return null;

  const track = {
    id: crypto.randomUUID(),
    label: label || `Track ${tracks.length + 1}`,
    color: nextTrackColor(),
    cues,
    visible: true,
    fileHandle,
    fileHandleFromPicker,
    undoStack: [],
    activeCueIdx: -1,
    qualityPanelIdx: -1,
    searchQuery: '',
    searchMatchSet: new Set(),
  };
  tracks.push(track);
  setActiveTrackIdx(tracks.length - 1);
  return track;
}

export function removeTrack(idx) {
  if (idx < 0 || idx >= tracks.length) return;
  tracks.splice(idx, 1);
  if (tracks.length === 0) {
    setActiveTrackIdx(-1);
  } else if (activeTrackIdx >= tracks.length) {
    setActiveTrackIdx(tracks.length - 1);
  } else if (activeTrackIdx > idx) {
    setActiveTrackIdx(activeTrackIdx - 1);
  }
}

export function renameTrack(idx, newLabel) {
  if (idx < 0 || idx >= tracks.length) return;
  tracks[idx].label = newLabel;
}

export function setActiveTrack(idx) {
  if (idx < 0 || idx >= tracks.length) return;
  setActiveTrackIdx(idx);
}

export function toggleTrackVisibility(idx) {
  if (idx < 0 || idx >= tracks.length) return;
  const track = tracks[idx];
  const visibleCount = tracks.filter(t => t.visible).length;
  if (track.visible && visibleCount <= 1 && idx === activeTrackIdx) return;
  track.visible = !track.visible;
  if (!track.visible && idx === activeTrackIdx) {
    const nextVisible = tracks.findIndex(t => t.visible);
    if (nextVisible >= 0) setActiveTrackIdx(nextVisible);
  }
}

export function canAddTrack() {
  return tracks.length < MAX_TRACKS;
}
