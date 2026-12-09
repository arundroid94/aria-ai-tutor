// Vision provider adapters (official REST APIs via native fetch — no SDK dependencies).
// Each returns the model's raw text reply; normalisation happens in normalize.js.
import { VISION_SYSTEM_PROMPT } from './prompt.js';

const TIMEOUT_MS = 25000;

export async function postJson(url, headers, body, label = 'Vision provider') {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = json?.error?.message || `HTTP ${res.status}`;
      throw Object.assign(new Error(`${label} error: ${msg}`), { status: res.status });
    }
    return json;
  } catch (err) {
    if (err.name === 'AbortError') throw Object.assign(new Error(`${label} timed out`), { status: 504 });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Google Gemini — generateContent with inline image, JSON response. */
export async function geminiVision({ apiKey, model, imageBase64, mimeType, userPrompt }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const json = await postJson(url, { 'x-goog-api-key': apiKey }, {
    systemInstruction: { parts: [{ text: VISION_SYSTEM_PROMPT }] },
    contents: [{
      role: 'user',
      parts: [{ text: userPrompt }, { inline_data: { mime_type: mimeType, data: imageBase64 } }],
    }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
  });
  const text = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (!text) throw new Error('Vision provider returned no content');
  return text;
}

/** OpenAI — Chat Completions with image_url (data URL), JSON object response. */
export async function openaiVision({ apiKey, model, imageBase64, mimeType, userPrompt }) {
  const json = await postJson('https://api.openai.com/v1/chat/completions', { Authorization: `Bearer ${apiKey}` }, {
    model,
    temperature: 0.1,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: VISION_SYSTEM_PROMPT },
      {
        role: 'user',
        content: [
          { type: 'text', text: userPrompt },
          { type: 'image_url', image_url: { url: `data:${mimeType};base64,${imageBase64}`, detail: 'high' } },
        ],
      },
    ],
  });
  const text = json?.choices?.[0]?.message?.content || '';
  if (!text) throw new Error('Vision provider returned no content');
  return text;
}
