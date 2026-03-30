import Anthropic from '@anthropic-ai/sdk';

const ALLOWED_MIME_TYPES = [
  'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/webm',
  'audio/ogg', 'audio/flac', 'audio/aac',
  'video/mp4', 'video/webm', 'video/quicktime',
];

// 16 kHz mono WAV at ~32 KB/s → 60 min ≈ 115 MB uncompressed, but in practice
// audio is resampled in-browser so payloads are much smaller. Allow up to 100 MB.
const MAX_FILE_MB = 100;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '110mb',
    },
  },
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'API key not configured on server' });
  }

  let body;
  try {
    body = req.body;
  } catch {
    return res.status(400).json({ error: 'Invalid request body' });
  }

  const { audioBase64, mimeType, language } = body || {};

  if (!audioBase64 || typeof audioBase64 !== 'string') {
    return res.status(400).json({ error: 'Missing audioBase64 field' });
  }
  if (!mimeType || !ALLOWED_MIME_TYPES.includes(mimeType)) {
    return res.status(400).json({ error: `Unsupported mimeType: ${mimeType}` });
  }

  const byteLength = Math.ceil(audioBase64.length * 0.75);
  if (byteLength > MAX_FILE_BYTES) {
    return res.status(413).json({ error: `Audio too large (${(byteLength / 1024 / 1024).toFixed(1)} MB). Max ${MAX_FILE_MB} MB.` });
  }

  const langInstruction = language && language !== 'auto'
    ? `The audio language is ${language}. Transcribe accordingly.`
    : 'Auto-detect the spoken language and transcribe accordingly.';

  const systemPrompt = `You are a professional subtitle transcription assistant.
Your task is to transcribe spoken audio into accurately timed subtitle cues.

Rules:
- Output ONLY valid JSON — an array of cue objects. No markdown, no explanation, no preamble.
- Each cue: { "start": <float seconds>, "end": <float seconds>, "text": "<transcribed text>" }
- Times must be accurate floating-point seconds (e.g. 1.23, 45.678).
- "start" must be strictly less than "end".
- Cues must be sorted by start time, non-overlapping.
- Each cue text: 1-2 lines, max ~42 chars per line. Split naturally at sentence boundaries.
- If no speech detected, return an empty array [].
${langInstruction}`;

  const userPrompt = `Please transcribe this audio file into subtitle cues. Return ONLY a JSON array.`;

  // Claude's messages API accepts audio/* MIME types directly.
  // If the client sent a video/* type for some reason, normalise to audio/mpeg.
  const audioMediaType = mimeType.startsWith('video/') ? 'audio/mpeg' : mimeType;

  try {
    const client = new Anthropic({ apiKey });

    const response = await client.messages.create({
      model: 'claude-opus-4-5',
      max_tokens: 8192,
      system: systemPrompt,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'document',
              source: {
                type: 'base64',
                media_type: audioMediaType,
                data: audioBase64,
              },
            },
            {
              type: 'text',
              text: userPrompt,
            },
          ],
        },
      ],
    });

    const usage = response.usage || {};
    const rawText = response.content?.[0]?.text || '';

    let cues;
    try {
      const jsonMatch = rawText.match(/\[[\s\S]*\]/);
      if (!jsonMatch) throw new Error('No JSON array found in response');
      cues = JSON.parse(jsonMatch[0]);
      if (!Array.isArray(cues)) throw new Error('Response is not an array');
    } catch (parseErr) {
      return res.status(502).json({
        error: 'Failed to parse AI response as JSON',
        raw: rawText.slice(0, 500),
      });
    }

    const validated = cues
      .filter(c =>
        typeof c.start === 'number' &&
        typeof c.end === 'number' &&
        typeof c.text === 'string' &&
        c.start < c.end &&
        c.text.trim().length > 0
      )
      .sort((a, b) => a.start - b.start);

    return res.status(200).json({
      cues: validated,
      usage: {
        inputTokens: usage.input_tokens ?? null,
        outputTokens: usage.output_tokens ?? null,
        totalTokens: (usage.input_tokens && usage.output_tokens)
          ? usage.input_tokens + usage.output_tokens
          : null,
      },
    });
  } catch (err) {
    console.error('AI API error:', err);
    const status = err?.status || 500;
    return res.status(status).json({ error: err?.message || 'Transcription failed' });
  }
}
