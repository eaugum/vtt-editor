import OpenAI from 'openai';
import { toFile } from 'openai/uploads';

// Vercel hard-caps request bodies at 4.5 MB. base64 overhead is ×4/3,
// so the raw WAV must be ≤ 3.3 MB to fit inside 4.5 MB of JSON.
const MAX_FILE_MB    = 3.5;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;
const DEFAULT_USD_PER_MINUTE = 0.006;

const ALLOWED_MIME_TYPES = [
  'audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/webm',
  'audio/ogg', 'audio/flac', 'audio/aac', 'audio/x-wav',
];

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = req.body || {};
  const { audioBase64, mimeType, language, clientKey, audioOffset } = body;

  const apiKey = resolveApiKey(clientKey);
  if (!apiKey) {
    return res.status(401).json({
      error: 'A valid OpenAI API key is required. Enter your key in the transcription dialog.',
    });
  }

  if (!audioBase64 || typeof audioBase64 !== 'string') {
    return res.status(400).json({ error: 'Missing audioBase64 field' });
  }
  if (!mimeType || !ALLOWED_MIME_TYPES.includes(mimeType)) {
    return res.status(400).json({ error: `Unsupported mimeType: ${mimeType}` });
  }

  const byteLength = Math.ceil(audioBase64.length * 0.75);
  if (byteLength > MAX_FILE_BYTES) {
    return res.status(413).json({
      error: `Chunk too large (${(byteLength / 1024 / 1024).toFixed(1)} MB decoded). Max ${MAX_FILE_MB} MB per chunk.`,
    });
  }

  const offset = typeof audioOffset === 'number' && audioOffset >= 0 ? audioOffset : 0;

  try {
    const audioBuffer = Buffer.from(audioBase64, 'base64');
    const extension = mimeType === 'audio/wav' ? 'wav'
      : mimeType === 'audio/mpeg' ? 'mp3'
      : mimeType === 'audio/mp4' ? 'm4a'
      : mimeType === 'audio/webm' ? 'webm'
      : mimeType === 'audio/ogg' ? 'ogg'
      : mimeType === 'audio/flac' ? 'flac'
      : 'wav';

    const file = await toFile(audioBuffer, `audio.${extension}`, { type: mimeType });

    const client = new OpenAI({ apiKey });

    const whisperParams = {
      file,
      model: 'whisper-1',
      response_format: 'verbose_json',
      timestamp_granularities: ['segment'],
    };

    if (language && language !== 'auto') {
      const langMap = {
        English: 'en', Norwegian: 'no', Swedish: 'sv', Danish: 'da',
        Finnish: 'fi', German: 'de', French: 'fr', Spanish: 'es',
        Portuguese: 'pt', Italian: 'it', Dutch: 'nl', Polish: 'pl',
        Russian: 'ru', Japanese: 'ja', Korean: 'ko', Chinese: 'zh',
        Arabic: 'ar',
      };
      const code = langMap[language] || language.toLowerCase().slice(0, 2);
      whisperParams.language = code;
    }

    const transcript = await client.audio.transcriptions.create(whisperParams);
    const usage = extractUsage(transcript);
    const rawSegments = transcript.segments || [];
    const cues = [];
    const MAX_CHARS = 80;

    for (const seg of rawSegments) {
      const text = seg.text.trim();
      if (!text) continue;
      const start = seg.start + offset;
      const end   = seg.end   + offset;
      if (text.length <= MAX_CHARS) {
        cues.push({ start, end, text });
      } else {
        const parts = splitText(text, MAX_CHARS);
        const segDur = end - start;
        parts.forEach((part, idx) => {
          cues.push({
            start: start + (idx / parts.length) * segDur,
            end:   start + ((idx + 1) / parts.length) * segDur,
            text: part,
          });
        });
      }
    }

    return res.status(200).json({
      cues,
      usage: {
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
        audioDurationSeconds: typeof transcript.duration === 'number' ? transcript.duration : null,
        audioDuration: transcript.duration ? Math.round(transcript.duration) : null,
        detectedLanguage: transcript.language ?? null,
        estimatedCostUsd: estimateCostUsd(transcript.duration),
      },
    });
  } catch (err) {
    console.error('Whisper API error:', err);
    return res.status(err?.status || 500).json({ error: err?.message || 'Transcription failed' });
  }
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

function extractUsage(transcript) {
  const usage = transcript?.usage || {};
  const inputTokens = usage.input_tokens ?? usage.prompt_tokens ?? usage.inputTokens ?? null;
  const outputTokens = usage.output_tokens ?? usage.completion_tokens ?? usage.outputTokens ?? null;
  const totalTokens = usage.total_tokens ?? usage.totalTokens
    ?? (typeof inputTokens === 'number' && typeof outputTokens === 'number'
      ? inputTokens + outputTokens
      : null);
  return { inputTokens, outputTokens, totalTokens };
}

function estimateCostUsd(audioSeconds) {
  if (typeof audioSeconds !== 'number' || audioSeconds <= 0) return null;
  const usdPerMinute = parseUsdPerMinute();
  return (audioSeconds / 60) * usdPerMinute;
}

function parseUsdPerMinute() {
  const raw = process.env.TRANSCRIBE_USD_PER_MINUTE;
  if (!raw) return DEFAULT_USD_PER_MINUTE;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_USD_PER_MINUTE;
  return parsed;
}
