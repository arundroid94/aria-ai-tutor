// Agora integration (Phase 2). Adapted from the official agent-quickstart-nextjs:
//   app/api/generate-agora-token/route.ts  → buildUserToken()
//   app/api/invite-agent/route.ts          → startAgent()   (cascading: ARES → OpenAI|Gemini → Murf)
//   app/api/stop-conversation/route.ts     → stopAgent()
// SDKs are imported lazily so the server (and camera features) still run before `npm install`.
import { config, AGENT_UID, AVATAR_UID, voiceMissing, handoverReady } from './config.js';
import { buildTeacherInstructions, TEACHER_GREETING, TEACHER_FAILURE } from './teacher-prompt.js';
import { normalizePrefs, murfRate } from './teaching-prefs.js';

const TOKEN_TTL_SECONDS = 3600;
const activeAgents = new Map(); // agentId → AgentSession (single-process, in-memory)
const sessionMeta = new Map();  // agentId → { grade, memory, prefs } (to rebuild instructions on a prefs change)

export class DependencyError extends Error {}
export class ConfigError extends Error {}

// CJS packages (e.g. agora-token) may expose some names only on `default` when Node's
// static export detection misses them. Merge default + named so every export resolves.
const interop = (mod) => {
  const base = mod?.default && typeof mod.default === 'object' ? mod.default : {};
  return { ...base, ...mod };
};

async function loadModule(name) {
  try {
    return interop(await import(name));
  } catch (err) {
    if (err.code === 'ERR_MODULE_NOT_FOUND') throw new DependencyError(`Missing dependency "${name}". Run: npm install`);
    throw err;
  }
}

function requireAgora() {
  if (!config.agora.appId || !config.agora.appCertificate) {
    throw new ConfigError('AGORA_APP_ID and AGORA_APP_CERTIFICATE must be set in .env');
  }
  return config.agora;
}

export function generateChannelName() {
  return `alc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Positive integer UID from input, else random (quickstart behaviour). */
export function resolveUid(input) {
  const n = Number.parseInt(input, 10);
  return Number.isInteger(n) && n > 0 ? n : Math.floor(Math.random() * 9_999_000) + 1000;
}

export const isValidChannel = (c) => typeof c === 'string' && /^[A-Za-z0-9_\-]{1,64}$/.test(c);

/** Combined RTC + RTM token (RtcTokenBuilder.buildTokenWithRtm), as in the quickstart. */
export async function buildUserToken({ uid, channel }) {
  const { appId, appCertificate } = requireAgora();
  const { RtcTokenBuilder, RtcRole } = await loadModule('agora-token');
  if (typeof RtcTokenBuilder?.buildTokenWithRtm !== 'function') {
    throw new DependencyError('agora-token is installed but RtcTokenBuilder.buildTokenWithRtm was not found. Run: npm install agora-token@^2.0.5');
  }
  const expire = Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS;
  const token = RtcTokenBuilder.buildTokenWithRtm(
    appId, appCertificate, channel, String(uid), RtcRole.PUBLISHER, expire, expire,
  );
  return { token, uid: String(uid), channel, appId, agentUid: AGENT_UID, avatarUid: AVATAR_UID, expiresIn: TOKEN_TTL_SECONDS };
}

export async function createClient() {
  const { appId, appCertificate, area } = requireAgora();
  const sdk = await loadModule('agora-agents');
  const client = new sdk.AgoraClient({ area: sdk.Area[area] ?? sdk.Area.US, appId, appCertificate });
  return { sdk, client };
}

// ASR keywords: improves recognition of maths vocabulary (ARES supports up to 128).
const ASR_KEYWORDS = ['Aria', 'equation', 'variable', 'coefficient', 'substitute', 'algebra', 'fraction', 'photosynthesis', 'chlorophyll', 'molecule', 'velocity', 'denominator', 'minus', 'plus'];

/**
 * Chat-completions params per OpenAI model family. Reasoning models (gpt-5*, o-series) reject
 * max_tokens/temperature and take max_completion_tokens + reasoning_effort instead.
 */
export function openaiParams(model, reasoningEffort = 'low') {
  if (/^(gpt-([5-9]|\d{2,})|o\d)/i.test(String(model))) {
    return { max_completion_tokens: 2500, reasoning_effort: reasoningEffort };
  }
  return { max_tokens: 900, temperature: 0.5 }; // room for board tags alongside the spoken reply
}

/** LLM vendor per LLM_PROVIDER. Image input enabled (join API: llm.input_modalities ["text","image"]). */
export function buildLlm(sdk, instructions, greeting, failure = TEACHER_FAILURE) {
  const { voice } = config;
  const common = {
    greetingMessage: greeting || TEACHER_GREETING,
    failureMessage: failure,
    maxHistory: 32,
    inputModalities: ['text', 'image'],
  };
  if (voice.llmProvider === 'gemini') {
    // Gemini style: system messages use parts[] (docs: models/llm/gemini)
    return new sdk.Gemini({
      ...common,
      apiKey: voice.gemini.apiKey,
      model: voice.gemini.model,
      systemMessages: systemMessages(instructions),
    });
  }
  // OpenAI BYOK (docs: models/llm/openai)
  return new sdk.OpenAI({
    ...common,
    apiKey: voice.openai.apiKey,
    url: 'https://api.openai.com/v1/chat/completions',
    model: voice.openai.model,
    systemMessages: systemMessages(instructions),
    params: openaiParams(voice.openai.model, voice.openai.reasoningEffort),
  });
}

/** LLM system message in the provider's format. */
function systemMessages(instructions) {
  return config.voice.llmProvider === 'gemini'
    ? [{ parts: [{ text: instructions }], role: 'user' }]
    : [{ role: 'system', content: instructions }];
}

/** Murf TTS (docs: models/tts/murf). 24 kHz output. rate: Teaching Preferences speaking speed. */
export function buildTts(sdk, rate = 0) {
  const { murf } = config.voice;
  const opts = {
    key: murf.apiKey,
    baseUrl: 'wss://global.api.murf.ai/v1/speech/stream-input',
    locale: murf.locale,
    rate,
    pitch: 0,
    model: murf.model,
    sampleRate: 24000,
    // 4 = skip [square-bracket] content: Aria's [board {...}] tags are never spoken
    // (join API tts.skip_patterns). The agent transcript still carries them for the board.
    skipPatterns: [4],
  };
  if (murf.voiceId) opts.voiceId = murf.voiceId;
  return new sdk.MurfTTS(opts);
}

/** Aria's pipeline pieces: ARES (ASR) → LLM → Murf (TTS) → Anam avatar. Everything else (turn detection, SAL, RTM) is shared below. */
const ARIA = {
  missing: voiceMissing,
  languages: () => config.voice.asrLanguage,
  stt: (sdk) => new sdk.AresSTT({
    keywords: ASR_KEYWORDS,
    // English + Hindi speech (code-switching): asr.params.language_hints
    ...(config.voice.asrLanguageHints.length ? { additionalParams: { language_hints: config.voice.asrLanguageHints } } : {}),
  }),
  // The human-tutor section is only included when the PSTN handoff is configured.
  instructions: ({ grade, memory, prefs }) => buildTeacherInstructions({ grade, memory, prefs, handover: handoverReady() }),
  failure: TEACHER_FAILURE,
  tts: (sdk, prefs) => buildTts(sdk, murfRate(prefs.speed)),
  avatarId: () => config.avatar.avatarId,
};

/** Start the cascading ARES → LLM → Murf teacher agent in the student's channel. Returns agent id. */
/**
 * Anam avatar (docs: models/avatar/anam). The avatar joins the channel as its own RTC user
 * (AVATAR_UID, with its own token) and publishes lip-synced video + audio of Aria's TTS.
 * Murf already outputs 24 kHz, Anam's default sample rate.
 */
async function buildAvatar(sdk, channel, avatarId = config.avatar.avatarId) {
  const { token } = await buildUserToken({ uid: AVATAR_UID, channel });
  return new sdk.AnamAvatar({
    apiKey: config.avatar.apiKey,
    avatarId,
    additionalParams: {
      agora_uid: AVATAR_UID,
      agora_token: token,
      sample_rate: 24000,
      quality: config.avatar.quality,
      video_encoding: 'H264',
    },
  });
}

/** Replace secrets in a join payload before showing it (internal config view). */
export function redactProperties(props) {
  const SECRET = /^(api_key|key|token|agora_token|apiKey)$/i;
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SECRET.test(k) && typeof x === 'string' ? '<redacted>' : walk(x)]));
    }
    return v;
  };
  return walk(props);
}

export const avatarAvailable = () => config.avatar.enabled;

// ARES accepts several languages, comma-separated (ASR_LANGUAGE=en-IN,hi-IN). The agora-agents SDK
// only validates a single language, so it gets the first one and the full list is written into the
// join payload (asr.language) when the session builds it; turn_detection.language is removed.
const asrLanguages = (value = config.voice.asrLanguage) => value.split(',').map((s) => s.trim()).filter(Boolean);
const sdkLanguage = 'en-US'; // placeholder for the SDK's validation only — removed from the payload below
/** Hooks the payload build: writes the full language list and keeps a copy of the properties sent. */
function withLanguages(agent, capture = {}, languages = config.voice.asrLanguage) {
  const all = asrLanguages(languages).join(',');
  const build = agent.toProperties.bind(agent);
  agent.toProperties = (opts) => {
    const props = build(opts);
    // The recognition language lives in asr.language only; turn_detection carries no language.
    if (props.turn_detection) delete props.turn_detection.language;
    if (props.asr) props.asr.language = all;
    capture.properties = props;
    return props;
  };
  return agent;
}

// Debug log of every agent start: agent id + the complete join request body (secrets redacted).
// On by default outside production; in production set LOG_AGENT_REQUEST=true (the body contains
// the full prompt, including the student's memory).
const logAgentRequest = () => config.nodeEnv !== 'production' || String(process.env.LOG_AGENT_REQUEST || '').toLowerCase() === 'true';
function logStart(agentId, name, properties) {
  if (!logAgentRequest() || !properties) return;
  const body = redactProperties({ name, properties });
  console.log(`\n[agent] started ${agentId}\n[agent] POST /v2/projects/{appid}/join body:\n${JSON.stringify(body, null, 2)}\n[agent] end of request body ${agentId}\n`);
}

export async function startAgent({ channel, requesterUid, grade, avatar = true, memory = '', greeting = null, prefs = null }) {
  const P = ARIA;
  const teaching = normalizePrefs(prefs);
  const missing = P.missing();
  if (missing.length) throw new ConfigError(`Voice agent not configured. Missing in .env: ${missing.join(', ')}`);
  const { sdk, client } = await createClient();
  const { Agent, AresSTT, ExpiresIn } = sdk;

  let agent = new Agent({
    client,
    // Interaction language drives ARES recognition (ARES has no language option of its own).
    // VAD values from the official quickstart invite-agent route; end-of-speech silence raised 480 → 640 ms
    // so students can pause mid-thought without being cut off.
    // Restored after trial: semantic end-of-speech (320/3000) + adaptive interrupts raised latency.
    turnDetection: {
      language: sdkLanguage,
      config: {
        speech_threshold: 0.5,
        start_of_speech: { mode: 'vad', vad_config: { interrupt_duration_ms: 160, prefix_padding_ms: 300 } },
        end_of_speech: { mode: 'vad', vad_config: { silence_duration_ms: 640 } },
      },
    },
    // From quickstart: RTM data channel is required for transcripts, agent state, metrics and errors in the browser.
    // SAL (Selective Attention Locking, beta — join API properties.sal): the agent locks onto the student's
    // voice and blocks other voices — including Aria's own voice leaking from laptop speakers into the mic.
    advancedFeatures: { enable_rtm: true, ...(config.voice.sal ? { enable_sal: true } : {}) },
    ...(config.voice.sal ? { sal: { sal_mode: 'locking' } } : {}),
    parameters: {
      audio_scenario: 'default',
      data_channel: 'rtm',
      enable_error_message: true,
      enable_metrics: true,
    },
  })
    .withStt(P.stt(sdk))
    .withLlm(buildLlm(sdk, P.instructions({ grade, memory, prefs: teaching }), greeting, P.failure))
    .withTts(P.tts(sdk, teaching));
  const withAvatar = avatar !== false && avatarAvailable() && Boolean(P.avatarId());
  if (withAvatar) agent = agent.withAvatar(await buildAvatar(sdk, channel, P.avatarId()));
  const sent = {};
  withLanguages(agent, sent, P.languages()); // last: the with*() builders return a new Agent

  const session = agent.createSession({
    channel,
    agentUid: AGENT_UID,
    remoteUids: [String(requesterUid)], // agent only listens to this student
    idleTimeout: 30,
    expiresIn: ExpiresIn.hours(1),
    debug: config.nodeEnv === 'development' && process.env.AGORA_DEBUG === '1',
  });

  let agentId;
  try {
    agentId = await session.start();
  } catch (err) {
    logStart('(start failed)', session._name ?? session.name, sent.properties); // the body that was rejected
    throw err;
  }
  logStart(agentId, session._name ?? session.name, sent.properties);
  activeAgents.set(agentId, session);
  sessionMeta.set(agentId, { grade, memory, prefs: teaching });
  return { agentId, avatar: withAvatar, prefs: teaching };
}

/**
 * Change Teaching Preferences mid-session: rebuild Aria's instructions and push them with the
 * Update agent configuration API (llm.system_messages). Style and language apply from her next
 * reply; speaking speed (TTS) cannot be updated live, so it applies to the next session.
 */
export async function updateTeachingPrefs(agentId, prefs) {
  const session = activeAgents.get(agentId);
  const meta = sessionMeta.get(agentId);
  if (!session || !meta) throw Object.assign(new Error('No active teacher session on this server. Start a new session.'), { statusCode: 409 });
  const next = normalizePrefs(prefs);
  const live = next.style !== meta.prefs.style || next.language !== meta.prefs.language;
  if (live) {
    const instructions = ARIA.instructions({ grade: meta.grade, memory: meta.memory, prefs: next });
    await session.update({ llm: { system_messages: systemMessages(instructions) } });
  }
  const speedPending = next.speed !== meta.prefs.speed;
  meta.prefs = { ...next, speed: meta.prefs.speed }; // the running TTS keeps its start speed
  return { prefs: next, applied: live, speedNextSession: speedPending };
}

function isAlreadyStopping(error) {
  const status = error?.statusCode;
  const reason = error?.body?.reason?.toLowerCase?.();
  const detail = (error?.body?.detail || error?.message || '').toLowerCase();
  return status === 404 || (reason === 'invalidrequest' && detail.includes('already in the process of shutting down'));
}

/** Idempotent stop (quickstart semantics). */
export async function stopAgent(agentId) {
  const { client } = await createClient();
  try {
    await client.stopAgent(agentId);
    return { state: 'stopped' };
  } catch (err) {
    if (isAlreadyStopping(err)) return { state: 'already-stopping' };
    throw err;
  } finally {
    activeAgents.delete(agentId);
    sessionMeta.delete(agentId);
  }
}

export const hasAgent = (agentId) => activeAgents.has(agentId);

/** Short-term conversation history of a running agent: [{ role: 'user' | 'assistant', content }]. */
export async function getAgentHistory(agentId) {
  const session = activeAgents.get(agentId);
  if (!session) throw Object.assign(new Error('No active teacher session on this server. Start a new session.'), { statusCode: 409 });
  const res = await session.getHistory();
  return res?.contents || [];
}

/**
 * Inject a context message into the live conversation (REST /think). Defaults chosen so
 * Aria's short acknowledgement ("let me take a look…") is not cut off, but a listening
 * agent responds immediately.
 */
export async function thinkAgent(agentId, text, options = {}) {
  const session = activeAgents.get(agentId);
  if (!session) throw Object.assign(new Error('No active teacher session on this server. Start a new session.'), { statusCode: 409 });
  return session.think(text, {
    on_listening_action: 'interrupt',
    on_thinking_action: 'append',
    on_speaking_action: 'append',
    interruptable: true,
    ...options,
  });
}

/** Best-effort cleanup on server shutdown so no agent keeps billing. */
export async function stopAllAgents() {
  const ids = [...activeAgents.keys()];
  await Promise.allSettled(ids.map((id) => stopAgent(id)));
  return ids.length;
}

/** Map SDK / REST errors to a safe client message (never leak secrets). */
export function describeAgentError(err) {
  if (err instanceof DependencyError) return { status: 503, error: err.message };
  if (err instanceof ConfigError) return { status: 503, error: err.message };
  const status = err?.statusCode ?? err?.status;
  const detail = err?.body?.detail || err?.body?.reason || err?.message || 'Agent request failed';
  if (status === 401 || status === 403) return { status: 502, error: 'Agora rejected the credentials. Check App ID / Certificate and that Conversational AI is enabled.' };
  if (status === 409) return { status: 409, error: err?.message?.startsWith('No active') ? err.message : 'An agent is already running in this channel.' };
  if (status === 504) return { status: 504, error: String(detail).slice(0, 200) };
  if (status === 429) return { status: 429, error: 'Agent concurrency limit reached. Try again shortly.' };
  return { status: 502, error: String(detail).slice(0, 300) };
}
