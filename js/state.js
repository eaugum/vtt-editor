// js/state.js
export const MAX_TRACKS = 5;
export const UNDO_LIMIT = 50;
export const MIN_DUR = 0.08;

export const TRACK_COLORS = [
  '#6366f1', // indigo
  '#10b981', // emerald
  '#f59e0b', // amber
  '#ef4444', // red
  '#8b5cf6', // violet
];

let _colorIdx = 0;
export function nextTrackColor() {
  const color = TRACK_COLORS[_colorIdx % TRACK_COLORS.length];
  _colorIdx++;
  return color;
}

export let tracks = [];
export let activeTrackIdx = -1;

export function activeTrack() {
  if (activeTrackIdx < 0 || activeTrackIdx >= tracks.length) return null;
  return tracks[activeTrackIdx];
}

export function setTracks(newTracks) { tracks = newTracks; }
export function setActiveTrackIdx(idx) { activeTrackIdx = idx; }

// Video state (shared, not per-track)
export let videoFileName = null;
export let videoFileSize = null;
export let videoWidth = null;
export let videoHeight = null;
export let duration = 0;
export let videoFPS = 25;
export let videoSource = null;     // 'local' | 'mux'
export let muxPlaybackId = null;   // set when videoSource === 'mux'

export function setVideoSource(v) { videoSource = v; }
export function setMuxPlaybackId(v) { muxPlaybackId = v; }

export function setVideoFileName(v) { videoFileName = v; }
export function setVideoFileSize(v) { videoFileSize = v; }
export function setVideoWidth(v) { videoWidth = v; }
export function setVideoHeight(v) { videoHeight = v; }
export function setDuration(v) { duration = v; }
export function setVideoFPS(v) { videoFPS = v; }

// Waveform
export let waveformPeaks = null;
export let waveformLoading = false;
export function setWaveformPeaks(v) { waveformPeaks = v; }
export function setWaveformLoading(v) { waveformLoading = v; }

// Subtitle font
export const FONT_SCALE_MIN = 0.01;
export const FONT_SCALE_MAX = 1.0;
export const FONT_SCALE_DEFAULT = 0.5;
export let subFontScale = FONT_SCALE_DEFAULT;
export function setSubFontScale(v) { subFontScale = v; }

// Timeline
export const PAD = 22;
export const EDGE_ZONE = 8;
export const SNAP_PX = 10;
export const TL_ZOOM_MIN = 1;
export const TL_ZOOM_MAX = 100;
export let tlZoom = 1;
export let tlScrollT = 0;
export function setTlZoom(v) { tlZoom = v; }
export function setTlScrollT(v) { tlScrollT = v; }

// Timeline layout bases
export const BASE_CH = 97;
export const BASE_RH = 20;
export const BASE_TY = 22;
export const BASE_TH = 36;
export const BASE_WGP = 5;
export const BASE_WH = 28;
export let timelineLayout = {
  CH: BASE_CH, RH: BASE_RH, TY: BASE_TY, TH: BASE_TH,
  WY: BASE_TY + BASE_TH + BASE_WGP, WH: BASE_WH, scale: 1
};

// Drag state
export let dragState = null;
export function setDragState(v) { dragState = v; }

// Timeline palette (set by theme)
export const timelinePaletteDark = {
  bg: '#0f1117', bg2: '#252836', bg3: '#13161f', ruler: '#1e2540', rulerText: '#525870',
  waveformBg: '#141824', waveformLoading: '#252836', waveformBorder: '#252836',
  cueBar: '#1e3a5f', cueBarActive: '#6366f1', cueOverlay: 'rgba(99,102,241,0.12)',
  cueBlock: '#1e3a5f', cueBlockActive: '#4338ca', cueBlockDrag: '#5b21b6',
  cueStroke: '#2563eb', cueStrokeActive: '#818cf8', cueStrokeDrag: '#a78bfa',
  cueText: '#ffffff', cueTextActive: '#ffffff', cueTime: '#ffffff', cueTimeActive: '#ffffff',
  cueGrip: 'rgba(255,255,255,0.35)', placeholder: '#2e3245', playhead: '#ef4444',
  cueBlockSearch: '#78400a', cueStrokeSearch: '#f59e0b'
};
export const timelinePaletteLight = {
  bg: '#e8eaef', bg2: '#dde0e6', bg3: '#eef0f4', ruler: '#c5cad4', rulerText: '#6b7280',
  waveformBg: '#d1d5dc', waveformLoading: '#dde0e6', waveformBorder: '#c5cad4',
  cueBar: '#93b4c4', cueBarActive: '#6366f1', cueOverlay: 'rgba(99,102,241,0.15)',
  cueBlock: '#94a3b8', cueBlockActive: '#4338ca', cueBlockDrag: '#5b21b6',
  cueStroke: '#3b82f6', cueStrokeActive: '#6366f1', cueStrokeDrag: '#818cf8',
  cueText: '#111827', cueTextActive: '#ffffff', cueTime: 'rgba(30,35,50,0.9)', cueTimeActive: '#ffffff',
  cueGrip: 'rgba(0,0,0,0.25)', placeholder: '#9ca3af', playhead: '#dc2626',
  cueBlockSearch: '#fef3c7', cueStrokeSearch: '#d97706'
};
export let timelinePalette = timelinePaletteDark;
export function setTimelinePalette(p) { timelinePalette = p; }
