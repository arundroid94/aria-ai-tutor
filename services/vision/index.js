// Visual Reasoning Layer (Phase 3): image → provider (Gemini | OpenAI) → normalised observation
// → deterministic math check. Runs off the real-time voice path (async HTTP), never blocks audio.
import { config } from '../config.js';
import { ConfigError } from '../agora.js';
import { buildVisionUserPrompt } from './prompt.js';
import { geminiVision, openaiVision } from './providers.js';
import { extractJson, normalizeObservation, withMathCheck } from './normalize.js';

let seq = 0;

export async function analyzeImage({ imageBase64, mimeType = 'image/jpeg', question, previousProblem }) {
  const { provider, geminiModel, openaiModel } = config.vision;
  const apiKey = provider === 'gemini' ? config.voice.gemini.apiKey : config.voice.openai.apiKey;
  if (!apiKey) throw new ConfigError('Vision needs GEMINI_API_KEY or OPENAI_API_KEY in .env');

  const model = provider === 'gemini' ? geminiModel : openaiModel;
  const userPrompt = buildVisionUserPrompt({ question, previousProblem });
  const started = Date.now();
  const call = provider === 'gemini' ? geminiVision : openaiVision;
  const text = await call({ apiKey, model, imageBase64, mimeType, userPrompt });
  const observation = withMathCheck(normalizeObservation(extractJson(text)));

  return {
    ...observation,
    id: `obs-${Date.now().toString(36)}-${++seq}`,
    createdAt: new Date().toISOString(),
    provider,
    model,
    latencyMs: Date.now() - started,
  };
}
