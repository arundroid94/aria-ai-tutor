// Central server configuration. Reads from process.env only — never hardcode secrets.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const envFile = path.join(root, '.env');

// Native .env loading (Node >= 20.12). Skipped under tests so results never depend on local secrets.
if (process.env.NODE_ENV !== 'test' && existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envFile);
}

const env = process.env;
const val = (key) => (env[key] || '').trim();
const has = (key) => Boolean(val(key));
const oneOf = (key, allowed, fallback) => (allowed.includes(val(key).toLowerCase()) ? val(key).toLowerCase() : fallback);

/** /lab/* pages: always in development; in production only with LAB_ENABLED=true. */
export function labAllowed(nodeEnv, flag) {
  return (nodeEnv || 'development') !== 'production' || String(flag || '').toLowerCase() === 'true';
}

export const AGENT_UID = '123456'; // shared by client + agent (quickstart lib/agora.ts)
export const AVATAR_UID = '123457'; // Anam avatar's own RTC publisher (must differ from every other uid)

const llmProvider = oneOf('LLM_PROVIDER', ['openai', 'gemini'], 'openai');

export const config = Object.freeze({
  root,
  publicDir: path.join(root, 'public'),
  nodeModulesDir: path.join(root, 'node_modules'),
  port: Number(env.PORT) || 3000,
  host: env.HOST || '127.0.0.1',
  nodeEnv: env.NODE_ENV || 'development',
  // Developer pages (/lab/*) are hidden in production unless LAB_ENABLED=true.
  labEnabled: labAllowed(env.NODE_ENV, val('LAB_ENABLED')),
  version: '0.6.0',
  phase: 6,
  agora: Object.freeze({
    appId: val('AGORA_APP_ID'),
    appCertificate: val('AGORA_APP_CERTIFICATE'),
    area: oneOf('AGORA_AREA', ['us', 'eu', 'ap'], 'us').toUpperCase(),
  }),
  // Cascading pipeline: ARES (ASR) → OpenAI | Gemini (LLM) → Murf (TTS)
  voice: Object.freeze({
    asrLanguage: val('ASR_LANGUAGE') || 'en-IN,hi-IN',
    // Optional ARES language hints (asr.params.language_hints), comma-separated. Off by default.
    asrLanguageHints: (val('ASR_LANGUAGE_HINTS') || '').split(',').map((s) => s.trim()).filter(Boolean),
    // Selective Attention Locking (ConvoAI beta): lock onto the student's voice. Off by default (it
    // dropped words from the student's speech); SAL_ENABLED=true turns it on.
    sal: val('SAL_ENABLED').toLowerCase() === 'true',
    llmProvider,
    openai: Object.freeze({
      apiKey: val('OPENAI_API_KEY'),
      model: val('OPENAI_LLM_MODEL') || 'gpt-4o-mini',
      // Reasoning models only (gpt-5*, o*): minimal | low | medium | high. Lower = faster replies.
      reasoningEffort: ['minimal', 'low', 'medium', 'high', 'none'].includes(val('OPENAI_REASONING_EFFORT')) ? val('OPENAI_REASONING_EFFORT') : 'low',
    }),
    gemini: Object.freeze({ apiKey: val('GEMINI_API_KEY'), model: val('GEMINI_LLM_MODEL') || 'gemini-3.6-flash' }),
    murf: Object.freeze({
      apiKey: val('MURF_API_KEY'),
      voiceId: val('MURF_VOICE_ID'),
      locale: val('MURF_LOCALE') || 'en-IN',
      model: val('MURF_MODEL') || 'FALCON',
    }),
  }),
  // Visual reasoning (Phase 3): AI_PROVIDER picks the vision model; falls back to whichever key exists.
  vision: Object.freeze({
    provider: (() => {
      const want = oneOf('AI_PROVIDER', ['gemini', 'openai'], 'gemini');
      const keyFor = { gemini: has('GEMINI_API_KEY'), openai: has('OPENAI_API_KEY') };
      if (keyFor[want]) return want;
      return keyFor.gemini ? 'gemini' : keyFor.openai ? 'openai' : want;
    })(),
    geminiModel: val('VISION_GEMINI_MODEL') || val('GEMINI_LLM_MODEL') || 'gemini-3.6-flash',
    openaiModel: val('VISION_OPENAI_MODEL') || 'gpt-4.1-mini',
    maxImageBytes: 6 * 1024 * 1024,
  }),
  // Phase 5: Anam video avatar through ConvoAI (docs: models/avatar/anam). Video+voice published by AVATAR_UID.
  avatar: Object.freeze({
    apiKey: val('ANAM_API_KEY'),
    avatarId: val('ANAM_AVATAR_ID'),
    quality: oneOf('ANAM_QUALITY', ['high', 'medium', 'low'], 'high'),
    enabled: has('ANAM_API_KEY') && has('ANAM_AVATAR_ID') && val('AVATAR_ENABLED').toLowerCase() !== 'false',
  }),
  // Human-tutor handoff: outbound call through the Agora PSTN gateway over a SIP trunk (e.g. Vobiz).
  // The tutor number lives only here (server side); the browser never sees it.
  pstn: Object.freeze({
    apiUrl: val('PSTN_API_URL') || 'https://sipcm.agora.io/v1/api/pstn',
    authHeader: val('PSTN_AUTH_HEADER'),
    region: val('PSTN_REGION') || 'AREA_CODE_AS',
    from: val('PSTN_FROM_NUMBER'),
    tutorNumber: val('PSTN_TUTOR_NUMBER'),
    // Gateway prompt on answer: false = connect at once (the coordinator's neutral opener is the voicemail guard).
    prompt: val('PSTN_PROMPT') || 'false',
    audioScenario: val('PSTN_AUDIO_SCENARIO') || '10', // 10 = tuned for AI agents
    ringSeconds: Number(val('HANDOVER_RING_SECONDS')) || 45, // how long to wait for the tutor to pick up
    hangupDelayMs: Number(val('PSTN_HANGUP_DELAY_MS')) || 5000, // lets the spoken goodbye finish before hanging up
    maxCallSeconds: Number(val('HANDOVER_MAX_SECONDS')) || 120,
    pollMs: Number(val('HANDOVER_POLL_MS')) || 2000, // how often the coordinator's conversation is read
    cooldownSeconds: Number(val('HANDOVER_COOLDOWN_SECONDS')) || 60,
    // Demo placeholder shown when the tutor can join now (no real join flow behind it yet).
    joinUrl: val('HANDOVER_JOIN_URL') || 'https://example.com/live-session',
    sip: Object.freeze({
      host: val('VOBIZ_SIP_HOST'),
      port: val('VOBIZ_SIP_PORT'),
      transport: val('VOBIZ_SIP_TRANSPORT') || 'udp',
      username: val('VOBIZ_SIP_USERNAME'),
      password: val('VOBIZ_SIP_PASSWORD'),
      srtp: val('VOBIZ_SIP_SRTP').toLowerCase() === 'true',
    }),
  }),
  // Phase 6: learning memory — a local SQLite file (node:sqlite, built into Node). No server, no login.
  memory: Object.freeze({
    enabled: val('MEMORY_ENABLED').toLowerCase() !== 'false',
    file: env.NODE_ENV === 'test' ? ':memory:' : path.resolve(root, val('MEMORY_DB') || 'data/learning.db'),
    // End-of-session summary model (uses the vision provider's key: Gemini or OpenAI).
    // Which provider writes summaries, practice sets and handoff briefings: openai | gemini.
    // Default: OpenAI when its key exists, else the vision provider. The other one is the fallback.
    provider: oneOf('SUMMARY_PROVIDER', ['openai', 'gemini'], ''),
    openaiModel: val('SUMMARY_OPENAI_MODEL') || 'gpt-4.1-mini',
    geminiModel: val('SUMMARY_GEMINI_MODEL') || val('VISION_GEMINI_MODEL') || val('GEMINI_LLM_MODEL') || 'gemini-3.6-flash',
  }),
  // Booleans only — secret values never leave this module via API.
  integrations: Object.freeze({
    agora: has('AGORA_APP_ID') && has('AGORA_APP_CERTIFICATE'),
    openai: has('OPENAI_API_KEY'),
    gemini: has('GEMINI_API_KEY'),
    murf: has('MURF_API_KEY'),
    anam: has('ANAM_API_KEY'),
  }),
});

/** Which required settings are missing for the voice agent (names only). */
export function voiceMissing() {
  const missing = [];
  if (!config.integrations.agora) missing.push('AGORA_APP_ID', 'AGORA_APP_CERTIFICATE');
  if (llmProvider === 'openai' && !config.integrations.openai) missing.push('OPENAI_API_KEY');
  if (llmProvider === 'gemini' && !config.integrations.gemini) missing.push('GEMINI_API_KEY');
  if (!config.integrations.murf) missing.push('MURF_API_KEY');
  return missing;
}
export const voiceReady = () => voiceMissing().length === 0;

/** Missing settings for the human-tutor handoff (names only): the voice agent's own plus the PSTN/SIP ones. */
export function handoverMissing() {
  const { pstn } = config;
  const missing = voiceMissing();
  if (!pstn.authHeader) missing.push('PSTN_AUTH_HEADER');
  if (!pstn.from) missing.push('PSTN_FROM_NUMBER');
  if (!pstn.tutorNumber) missing.push('PSTN_TUTOR_NUMBER');
  if (!pstn.sip.host) missing.push('VOBIZ_SIP_HOST');
  if (!pstn.sip.username) missing.push('VOBIZ_SIP_USERNAME');
  if (!pstn.sip.password) missing.push('VOBIZ_SIP_PASSWORD');
  return missing;
}
export const handoverReady = () => handoverMissing().length === 0;
export const visionReady =() => (config.vision.provider === 'gemini' ? config.integrations.gemini : config.integrations.openai);

// Safe, non-secret subset exposed to the browser.
export function publicConfig() {
  const { voice } = config;
  return {
    app: 'Agora AI Learning Companion',
    version: config.version,
    phase: config.phase,
    subject: { id: 'math', name: 'Mathematics', topic: 'Linear equations', grade: 'Classes 8–10' },
    voice: {
      pipeline: 'cascading',
      asr: `ares (${voice.asrLanguage})`,
      llm: `${voice.llmProvider} (${voice[voice.llmProvider].model})`,
      tts: `murf (${voice.murf.model})`,
      agentUid: AGENT_UID,
      avatarUid: AVATAR_UID,
      missing: voiceMissing(),
    },
    vision: {
      provider: config.vision.provider,
      model: config.vision.provider === 'gemini' ? config.vision.geminiModel : config.vision.openaiModel,
    },
    features: {
      camera: true,
      conversationalAI: voiceReady(),
      visualIntelligence: visionReady(),
      whiteboard: false, // Phase 4
      humanHandover: handoverReady(), // PSTN handoff to a human tutor configured (booleans only)
      avatar: config.avatar.enabled, // Phase 5: Anam
      learningMemory: config.memory.enabled, // Phase 6: local SQLite
    },
    integrationsConfigured: { ...config.integrations },
  };
}
