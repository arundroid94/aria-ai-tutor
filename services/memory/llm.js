// JSON-mode LLM call for learning-memory jobs (session summaries, practice sets) and the human-tutor
// handoff summary. Provider order: SUMMARY_PROVIDER if set, otherwise OpenAI when its key exists,
// otherwise the vision provider. If the first provider fails (e.g. a spending cap), the other one is
// tried when its key exists. Returns raw text, or null when no key is set.
import { config } from '../config.js';
import { postJson } from '../vision/providers.js';

const callGemini = async ({ system, user, temperature, label }) => {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.memory.geminiModel)}:generateContent`;
  const json = await postJson(url, { 'x-goog-api-key': config.voice.gemini.apiKey }, {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: 'user', parts: [{ text: user }] }],
    generationConfig: { responseMimeType: 'application/json', temperature },
  }, label);
  return json?.candidates?.[0]?.content?.parts?.map((x) => x.text || '').join('') || '';
};

const callOpenAI = async ({ system, user, label }) => {
  const json = await postJson('https://api.openai.com/v1/chat/completions', { Authorization: `Bearer ${config.voice.openai.apiKey}` }, {
    model: config.memory.openaiModel,
    response_format: { type: 'json_object' },
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
  }, label);
  return json?.choices?.[0]?.message?.content || '';
};

/** Providers to try, in order (only those with a key). Exported for tests. */
export function providerOrder() {
  const has = { gemini: Boolean(config.voice.gemini.apiKey), openai: Boolean(config.voice.openai.apiKey) };
  const first = config.memory.provider || (has.openai ? 'openai' : config.vision.provider);
  return [first, first === 'openai' ? 'gemini' : 'openai'].filter((p) => has[p]);
}

export async function llmJson({ system, user, temperature = 0.2, label = 'Learning LLM' }) {
  const order = providerOrder();
  if (!order.length) return null;
  let lastError;
  for (const provider of order) {
    try {
      return await (provider === 'gemini' ? callGemini : callOpenAI)({ system, user, temperature, label });
    } catch (err) {
      lastError = err;
      if (order.length > 1) console.warn(`[memory] ${provider} failed for "${label}", trying the other provider: ${String(err?.message || err).slice(0, 120)}`);
    }
  }
  throw lastError;
}
