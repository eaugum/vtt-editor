import OpenAI from 'openai';
import { toFile } from 'openai/uploads';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ffmpegPath from 'ffmpeg-static';

// Audio extracted from the Mux HLS stream is split into time segments so each
// stays well under Whisper's 25 MB upload limit. 900s of mono 16 kHz mp3 at
// 64 kbps is ~7 MB.
const SEGMENT_SECONDS = 900;
const DEFAULT_USD_PER_MINUTE = 0.006;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = req.body || {};
  const { playbackId, language, clientKey } = body;

  const apiKey = resolveApiKey(clientKey);
  if (!apiKey) {
    return res.status(401).json({
      error: 'A valid OpenAI API key is required. Enter your key in the transcription dialog.',
    });
  }

  if (!playbackId || typeof playbackId !== 'string' || !/^[A-Za-z0-9]{10,200}$/.test(playbackId)) {
    return res.status(400).json({ error: 'Invalid Mux playback ID.' });
  }

  const hlsUrl = `https://stream.mux.com/${playbackId}.m3u8`;
  let workDir = null;

  try {
    workDir = await mkdtemp(join(tmpdir(), 'mux-tx-'));

    try {
      await transcodeSegments(hlsUrl, workDir);
    } catch (err) {
      return res.status(err.statusCode || 502).json({ error: err.message });
    }

    const segmentFiles = (await readdir(workDir))
      .filter(f => f.endsWith('.mp3'))
      .sort();

    if (segmentFiles.length === 0) {
      return res.status(200).json({ cues: [], usage: null });
    }

    const client = new OpenAI({ apiKey });
    const langCode = resolveLanguageCode(language);

    const allCues = [];
    let offset = 0;
    let totalDuration = 0;
    let detectedLanguage = null;
    const MAX_CHARS = 80;

    for (const fname of segmentFiles) {
      const buf = await readFile(join(workDir, fname));
      if (buf.byteLength > MAX_FILE_BYTES) {
        return res.status(413).json({
          error: `Audio segment too large (${(buf.byteLength / 1024 / 1024).toFixed(1)} MB). The video may be too long to transcribe.`,
        });
      }

      const file = await toFile(buf, fname, { type: 'audio/mpeg' });
      const whisperParams = {
        file,
        model: 'whisper-1',
        response_format: 'verbose_json',
        timestamp_granularities: ['segment'],
      };
      if (langCode) whisperParams.language = langCode;

      const transcript = await client.audio.transcriptions.create(whisperParams);

      for (const seg of (transcript.segments || [])) {
        const text = seg.text.trim();
        if (!text) continue;
        const start = seg.start + offset;
        const end = seg.end + offset;
        if (text.length <= MAX_CHARS) {
          allCues.push({ start, end, text });
        } else {
          const parts = splitText(text, MAX_CHARS);
          const segDur = end - start;
          parts.forEach((part, idx) => {
            allCues.push({
              start: start + (idx / parts.length) * segDur,
              end: start + ((idx + 1) / parts.length) * segDur,
              text: part,
            });
          });
        }
      }

      // Advance the offset by the actual decoded length of this segment so cue
      // times stay accurate across segment boundaries.
      const segDuration = typeof transcript.duration === 'number' ? transcript.duration : SEGMENT_SECONDS;
      offset += segDuration;
      totalDuration += segDuration;
      if (!detectedLanguage && transcript.language) detectedLanguage = transcript.language;
    }

    allCues.sort((a, b) => a.start - b.start);

    return res.status(200).json({
      cues: allCues,
      usage: {
        audioDuration: totalDuration > 0 ? Math.round(totalDuration) : null,
        detectedLanguage: detectedLanguage || null,
        estimatedCostUsd: estimateCostUsd(totalDuration),
      },
    });
  } catch (err) {
    console.error('Mux transcription error:', err);
    return res.status(err?.status || 500).json({ error: err?.message || 'Transcription failed' });
  } finally {
    if (workDir) rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

// ── Extract audio from the HLS stream into segmented mp3 files ──
function transcodeSegments(hlsUrl, outDir) {
  return new Promise((resolve, reject) => {
    const args = [
      '-hide_banner', '-loglevel', 'error',
      '-i', hlsUrl,
      '-vn',
      '-ac', '1',
      '-ar', '16000',
      '-c:a', 'libmp3lame',
      '-b:a', '64k',
      '-f', 'segment',
      '-segment_time', String(SEGMENT_SECONDS),
      join(outDir, 'seg_%04d.mp3'),
    ];

    const proc = spawn(ffmpegPath, args);
    let stderr = '';
    proc.stderr.on('data', d => { stderr += d.toString(); });
    proc.on('error', err => reject(Object.assign(new Error(`Could not start audio extractor: ${err.message}`), { statusCode: 500 })));
    proc.on('close', code => {
      if (code === 0) return resolve();
      const lower = stderr.toLowerCase();
      if (lower.includes('403') || lower.includes('forbidden')) {
        reject(Object.assign(new Error('This Mux video uses a signed playback policy, which is not supported. Only public playback IDs can be transcribed.'), { statusCode: 403 }));
      } else if (lower.includes('404') || lower.includes('not found')) {
        reject(Object.assign(new Error('Mux video not found. Check that the playback ID is correct.'), { statusCode: 404 }));
      } else {
        reject(Object.assign(new Error('Could not read audio from the Mux stream.'), { statusCode: 502 }));
      }
    });
  });
}

function resolveApiKey(clientKey) {
  const passphrase = process.env.OWNER_PASSPHRASE;
  if (passphrase && clientKey && clientKey.trim() === passphrase.trim()) {
    return process.env.OPENAI_API_KEY || null;
  }
  if (clientKey && clientKey.trim().startsWith('sk-')) {
    return clientKey.trim();
  }
  return null;
}

function resolveLanguageCode(language) {
  if (!language || language === 'auto') return null;
  const langMap = {
    English: 'en', Norwegian: 'no', Swedish: 'sv', Danish: 'da',
    Finnish: 'fi', German: 'de', French: 'fr', Spanish: 'es',
    Portuguese: 'pt', Italian: 'it', Dutch: 'nl', Polish: 'pl',
    Russian: 'ru', Japanese: 'ja', Korean: 'ko', Chinese: 'zh',
    Arabic: 'ar',
  };
  return langMap[language] || language.toLowerCase().slice(0, 2);
}

function splitText(text, maxChars) {
  const sentences = text.match(/[^.!?]+[.!?]*/g) || [text];
  const parts = [];
  let current = '';
  for (const s of sentences) {
    const candidate = current ? current + ' ' + s.trim() : s.trim();
    if (candidate.length > maxChars && current) {
      parts.push(current.trim());
      current = s.trim();
    } else {
      current = candidate;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts.length ? parts : [text];
}

function estimateCostUsd(audioSeconds) {
  if (typeof audioSeconds !== 'number' || audioSeconds <= 0) return null;
  const raw = process.env.TRANSCRIBE_USD_PER_MINUTE;
  let usdPerMinute = DEFAULT_USD_PER_MINUTE;
  const parsed = Number(raw);
  if (raw && Number.isFinite(parsed) && parsed > 0) usdPerMinute = parsed;
  return (audioSeconds / 60) * usdPerMinute;
}
