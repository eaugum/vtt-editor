// js/waveform.js
import { setWaveformPeaks, setWaveformLoading } from './state.js';

export async function loadWaveform(file, drawTimeline) {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    const numCh = audioBuffer.numberOfChannels;
    const len = audioBuffer.length;
    const mono = new Float32Array(len);
    for (let ch = 0; ch < numCh; ch++) {
      const data = audioBuffer.getChannelData(ch);
      for (let i = 0; i < len; i++) mono[i] += data[i] / numCh;
    }
    const sr = audioBuffer.sampleRate;
    const binSamples = Math.floor(sr / 200);
    const numBins = Math.ceil(len / binSamples);
    const peaks = new Float32Array(numBins);
    for (let b = 0; b < numBins; b++) {
      let max = 0;
      const start = b * binSamples;
      const end = Math.min(start + binSamples, len);
      for (let i = start; i < end; i++) {
        const abs = Math.abs(mono[i]);
        if (abs > max) max = abs;
      }
      peaks[b] = max;
    }
    setWaveformPeaks(peaks);
    setWaveformLoading(false);
    await audioCtx.close();
    drawTimeline();
  } catch (e) {
    console.warn('Waveform decode failed:', e);
    setWaveformLoading(false);
    drawTimeline();
  }
}
