import OpenAI from 'openai';

// Translate subtitle cue texts with an LLM, preserving order and count so the
// caller can re-attach the original timestamps. Cues are sent in batches to
// stay within token limits and keep the 1:1 alignment robust.
const MODEL = 'gpt-4o-mini';
const BATCH_SIZE = 80;
const MAX_CUES = 5000;

// gpt-4o-mini pricing (USD per token)
const USD_PER_INPUT_TOKEN = 0.15 / 1_000_000;
const USD_PER_OUTPUT_TOKEN = 0.60 / 1_000_000;

const ALLOWED_LANGUAGES = [
  'English', 'Norwegian', 'Swedish', 'Danish', 'Finnish', 'German', 'French',
  'Spanish', 'Portuguese', 'Italian', 'Dutch', 'Polish', 'Russian', 'Japanese',
  'Korean', 'Chinese', 'Arabic',
];

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = req.body || {};
  const { cues, targetLanguage, sourceLanguageHint, clientKey } = body;

  const apiKey = resolveApiKey(clientKey);
  if (!apiKey) {
    return res.status(401).json({
      error: 'A valid OpenAI API key is required. Enter your key in the translation dialog.',
    });
  }

  if (!Array.isArray(cues) || cues.length === 0) {
    return res.status(400).json({ error: 'No subtitle cues to translate.' });
  }
  if (cues.length > MAX_CUES) {
    return res.status(413).json({ error: `Too many cues to translate (${cues.length}). Max ${MAX_CUES}.` });
  }
  if (!targetLanguage || !ALLOWED_LANGUAGES.includes(targetLanguage)) {
    return res.status(400).json({ error: `Unsupported target language: ${targetLanguage}` });
  }

  const texts = cues.map(c => (c && typeof c.text === 'string') ? c.text : '');

  try {
    const client = new OpenAI({ apiKey });
    const translations = [];
    let inputTokens = 0;
    let outputTokens = 0;

    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      const batch = texts.slice(i, i + BATCH_SIZE);
      const result = await translateBatch(client, batch, targetLanguage, sourceLanguageHint);
      translations.push(...result.lines);
      inputTokens += result.inputTokens;
      outputTokens += result.outputTokens;
    }

    if (translations.length !== texts.length) {
      return res.status(502).json({ error: 'Translation returned a mismatched number of lines. Please try again.' });
    }

    return res.status(200).json({
      translations,
      usage: {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        estimatedCostUsd: inputTokens * USD_PER_INPUT_TOKEN + outputTokens * USD_PER_OUTPUT_TOKEN,
      },
    });
  } catch (err) {
    console.error('Translation error:', err);
    return res.status(err?.status || 500).json({ error: err?.message || 'Translation failed' });
  }
}

async function translateBatch(client, lines, targetLanguage, sourceLanguageHint) {
  const sourceNote = sourceLanguageHint
    ? `The source text is in ${sourceLanguageHint}. `
    : '';
  const system =
    `You are a professional subtitle translator. ${sourceNote}` +
    `Translate each line in the "lines" array into ${targetLanguage}. ` +
    `Preserve the meaning, tone and register, and keep any line breaks (\\n) within a line. ` +
    `Do NOT merge, split, reorder, add or remove lines. ` +
    `Respond ONLY with a JSON object of the form {"lines": [...]} containing exactly ${lines.length} ` +
    `translated strings, in the same order as the input.`;

  const completion = await client.chat.completions.create({
    model: MODEL,
    temperature: 0.2,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: JSON.stringify({ lines }) },
    ],
  });

  const content = completion.choices?.[0]?.message?.content || '{}';
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error('Translation model returned invalid JSON.');
  }
  const out = Array.isArray(parsed.lines) ? parsed.lines : null;
  if (!out || out.length !== lines.length) {
    throw new Error('Translation model returned a mismatched number of lines.');
  }

  return {
    lines: out.map(s => typeof s === 'string' ? s : String(s ?? '')),
    inputTokens: completion.usage?.prompt_tokens ?? 0,
    outputTokens: completion.usage?.completion_tokens ?? 0,
  };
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
