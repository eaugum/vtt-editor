import OpenAI from 'openai';
import { toFile } from 'openai/uploads';

// Whisper accepts up to 25 MB per request.
const MAX_FILE_MB = 24;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;

const ALLOWED_MIME_TYPES = [
  'audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/webm',
  'audio/ogg', 'audio/flac', 'audio/aac', 'audio/x-wav',
];

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '40mb',
    },
  },
};

function resolveApiKey(clientKey) {
  // If the client sent the owner passphrase, use the server-side key silently.
  const passphrase = process.env.OWNER_PASSPHRASE;
  if (passphrase && clientKey && clientKey.trim() === passphrase.trim()) {
    return process.env.OPENAI_API_KEY || null;
  }
  // If the client sent what looks like a real OpenAI key, use it.
  if (clientKey && clientKey.trim().startsWith('sk-')) {
    return clientKey.trim();
  }
  return null;
}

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
      error: `Audio too large (${(byteLength / 1024 / 1024).toFixed(1)} MB). Max ${MAX_FILE_MB} MB after extraction. Try a shorter clip.`,
    });
  }

  // audioOffset (seconds) is the silence duration trimmed from the start of the WAV
  // in the browser. Add it back to all returned timestamps so cues align with the
  // original video timeline.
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

    const rawSegments = transcript.segments || [];
    const cues = [];
    const MAX_CHARS = 80;

    for (const seg of rawSegments) {
      const text = seg.text.trim();
      if (!text) continue;

      // Apply the silence offset so timestamps match the original video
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

    const totalDuration = transcript.duration ?? null;

    return res.status(200).json({
      cues,
      usage: {
        audioDuration: totalDuration ? Math.round(totalDuration) : null,
        detectedLanguage: transcript.language ?? null,
      },
    });
  } catch (err) {
    console.error('Whisper API error:', err);
    const status = err?.status || 500;
    const msg = err?.message || 'Transcription failed';
    return res.status(status).json({ error: msg });
  }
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
