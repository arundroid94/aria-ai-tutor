// Agora Conversational AI Layer (Phase 2) — vanilla JS port of the official quickstart client:
//   components/LandingPage.tsx           → start(): token → (agent invite ∥ RTM login) → conversation; stop()
//   components/ConversationComponent.tsx → RTC join/publish, toolkit events, agent presence, token renewal
// Emits: 'status' {status, error?}, 'agent' {uiState}, 'transcript' {turns}, 'metric' {metric},
//        'mic' {enabled}, 'issue' {message, tone}
import { api } from '../api.js';
import { prefs, teachingPrefs } from '../ui.js';
import { studentId } from '../memory/recorder.js';
import { loadAll } from './sdk-loader.js';
import { noiseSuppression } from './noise-suppression.js';
import { mapAgentUiState, normalizeTranscript } from './transcript-utils.js';

export class VoiceSession extends EventTarget {
  constructor() {
    super();
    this.status = 'idle'; // idle | starting | live | ending | error
    this._reset();
  }

  _reset() {
    this.ctx = null; // { token, uid, channel, appId, agentUid }
    this.agentId = null;
    this.sessionId = null; // learning-memory session (Phase 6), null when memory is off
    this.client = null;
    this.rtm = null;
    this.mic = null;
    this.ai = null;
    this.micEnabled = true;
    this.agentJoined = false;
    this.agentState = null;
    this.avatarExpected = false;
    this.avatarAudio = false;
    this.connectionState = 'DISCONNECTED';
    this.startedAt = 0;
  }

  get isActive() { return this.status === 'starting' || this.status === 'live'; }

  /** intent: new | continue | practice | homework (landing page card). */
  async start({ intent = 'new' } = {}) {
    if (this.isActive || this.status === 'ending') return;
    this.intent = intent;
    const run = (this._run = Symbol('run'));
    const cancelled = () => this._run !== run;
    this._setStatus('starting');
    this._emitAgent();

    try {
      // 1. SDKs + token in parallel.
      const [sdk, ctx] = await Promise.all([loadAll(), api.agoraToken()]);
      if (cancelled()) return;
      const { AgoraRTC, AgoraRTM, toolkit } = sdk;
      this.ctx = ctx;
      this.sdk = sdk;

      // 2. Microphone first: a permission problem should surface before we start (and pay for) an agent.
      try { AgoraRTC.setParameter?.('ENABLE_AUDIO_PTS', true); } catch { /* optional */ }
      AgoraRTC.onAutoplayFailed = () =>
        this._issue('Click anywhere on the page to enable Aria’s audio.', 'warning');
      // Browser 3A on explicitly (docs: createMicrophoneAudioTrack AEC/ANS/AGC). AEC removes Aria's own voice
      // coming back from the speakers, so she doesn't hear herself and answer her own words.
      this.mic = await AgoraRTC.createMicrophoneAudioTrack({ AEC: true, ANS: true, AGC: true }).catch((err) => { throw micError(err); });
      if (cancelled()) return this._cleanupLocal();

      // 2b. AI noise suppression on the mic before it is published. Never blocks the lesson: if the
      //     extension is slow to load, publishing continues and it takes over when ready.
      const ains = noiseSuppression.attach(AgoraRTC, this.mic, {
        enabled: prefs.get('audio.ains', true),
        strength: prefs.get('audio.ainsStrength', 'soft'),
      });
      await Promise.race([ains, new Promise((r) => setTimeout(r, 3000))]);
      if (cancelled()) return this._cleanupLocal();

      // 3. Agent invite ∥ RTM login + subscribe (quickstart LandingPage step 2).
      const [agentRes, rtmRes] = await Promise.allSettled([
        api.startAgent({ uid: ctx.uid, channel: ctx.channel, grade: prefs.get('student.grade', 8), avatar: prefs.get('avatar.enabled', true), studentId: studentId(), intent, prefs: teachingPrefs() }),
        (async () => {
          const rtm = new AgoraRTM.RTM(ctx.appId, ctx.uid); // identity must match the token subject
          await rtm.login({ token: ctx.token });
          await rtm.subscribe(ctx.channel);
          return rtm;
        })(),
      ]);
      if (agentRes.status === 'fulfilled') {
        this.agentId = agentRes.value.agent_id;
        this.sessionId = agentRes.value.session_id || null;
        this.avatarExpected = Boolean(agentRes.value.avatar);
        this._emit('avatar', { expected: this.avatarExpected, track: null });
      }
      if (rtmRes.status === 'fulfilled') this.rtm = rtmRes.value;
      if (agentRes.status === 'rejected') throw new Error(`Couldn’t start the AI teacher: ${agentRes.reason.message}`);
      if (rtmRes.status === 'rejected') throw new Error('Couldn’t connect the messaging channel (RTM). Check that RTM is enabled for this Agora project.');
      if (cancelled()) return this._teardown();

      // 4. RTC join + toolkit (quickstart ConversationComponent).
      const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
      this.client = client;
      this._bindRtc(client);
      await client.join(ctx.appId, ctx.channel, ctx.token, Number(ctx.uid));
      if (cancelled()) return this._teardown();

      const { AgoraVoiceAI, AgoraVoiceAIEvents, TranscriptHelperMode } = toolkit;
      const ai = await AgoraVoiceAI.init({
        rtcEngine: client,
        rtmConfig: { rtmEngine: this.rtm }, // toolkit 1.2.0 reads cfg.rtmConfig.rtmEngine
        renderMode: TranscriptHelperMode.TEXT,
        enableLog: false,
      });
      this.ai = ai;
      // Register handlers before subscribeMessage().
      ai.on(AgoraVoiceAIEvents.TRANSCRIPT_UPDATED, (t) => {
        this._emit('transcript', { turns: normalizeTranscript([...t], this.ctx?.uid, this.ctx?.agentUid) });
      });
      ai.on(AgoraVoiceAIEvents.AGENT_STATE_CHANGED, (_, event) => {
        this.agentState = event?.state ?? null;
        this._emitAgent();
      });
      ai.on(AgoraVoiceAIEvents.AGENT_METRICS, (_, metric) => this._emit('metric', { metric }));
      ai.on(AgoraVoiceAIEvents.AGENT_ERROR, (_, error) =>
        this._issue(`Teacher error (${error?.type ?? 'agent'}): ${error?.message ?? 'unknown'}`, 'danger'));
      ai.on(AgoraVoiceAIEvents.MESSAGE_ERROR, (_, error) => console.warn('[voice] message error', error));
      ai.subscribeMessage(ctx.channel);

      await client.publish([this.mic]);
      if (cancelled()) return this._teardown();

      this.startedAt = Date.now();
      this._setStatus('live');
      this._emitAgent();
    } catch (err) {
      if (cancelled()) return;
      console.error('[voice] start failed', err);
      await this._teardown();
      this._setStatus('error', { error: err });
    }
  }

  async stop() {
    if (this.status === 'idle' || this.status === 'ending') return;
    this._run = null; // cancel any in-flight start
    this._setStatus('ending');
    await this._teardown();
    this._setStatus('idle');
    this._emitAgent();
  }

  async setMicEnabled(enabled) {
    // Mute via track.setEnabled() only — publish state is untouched (quickstart guidance).
    if (!this.mic) return;
    await this.mic.setEnabled(enabled);
    this.micEnabled = enabled;
    this._emit('mic', { enabled });
  }

  /** Called on page unload — best effort, synchronous. */
  abandon() {
    if (this.agentId) api.stopAgentBeacon(this.agentId);
  }

  // ---- internals ----
  _bindRtc(client) {
    const isAvatar = (user) => String(user.uid) === String(this.ctx?.avatarUid);
    const isAgent = (user) => String(user.uid) === String(this.ctx?.agentUid);
    client.on('user-published', async (user, mediaType) => {
      try {
        await client.subscribe(user, mediaType);
        if (mediaType === 'video') {
          // Phase 5: the Anam avatar publishes Aria's lip-synced video from its own uid.
          if (isAvatar(user)) this._emit('avatar', { expected: true, track: user.videoTrack });
          return;
        }
        // Audio: when the avatar speaks, its audio is the one in sync with the face —
        // never play the agent's own track at the same time (no echo/double voice).
        if (isAvatar(user)) {
          this.avatarAudio = true;
          client.remoteUsers.filter(isAgent).forEach((u) => u.audioTrack?.stop());
        } else if (isAgent(user) && this.avatarAudio) return;
        user.audioTrack?.play();
      } catch (err) {
        console.warn('[voice] subscribe failed', mediaType, err);
      }
    });
    client.on('user-unpublished', (user, mediaType) => {
      if (!isAvatar(user)) return;
      if (mediaType === 'video') this._emit('avatar', { expected: this.avatarExpected, track: null });
      if (mediaType === 'audio') {
        this.avatarAudio = false; // fall back to the agent's own voice
        client.remoteUsers.filter(isAgent).forEach((u) => u.audioTrack?.play());
      }
    });
    client.on('user-joined', (user) => {
      if (String(user.uid) === String(this.ctx?.agentUid)) { this.agentJoined = true; this._emitAgent(); }
    });
    client.on('user-left', (user, reason) => {
      if (isAvatar(user)) { this.avatarAudio = false; this._emit('avatar', { expected: false, track: null }); return; }
      if (String(user.uid) !== String(this.ctx?.agentUid)) return;
      this.agentJoined = false;
      this._emitAgent();
      if (this.status === 'live') {
        this._issue('Aria left the session (idle or ended). Start a new session to continue.', 'warning');
        this.stop();
      }
    });
    client.on('connection-state-change', (cur) => { this.connectionState = cur; this._emitAgent(); });
    client.on('token-privilege-will-expire', () => this._renewTokens());
  }

  async _renewTokens() {
    try {
      const { token } = await api.agoraToken({ uid: this.ctx.uid, channel: this.ctx.channel });
      await this.client?.renewToken(token);
      await this.rtm?.renewToken(token);
    } catch (err) {
      console.error('[voice] token renewal failed', err);
      this._issue('Session token could not be renewed. The session may end soon.', 'warning');
    }
  }

  async _teardown() {
    const { agentId, ai, mic, client, rtm } = this;
    if (agentId) await api.stopAgent(agentId).catch((e) => console.warn('[voice] stop agent', e.message));
    await noiseSuppression.detach();
    try { ai?.unsubscribe(); ai?.destroy(); } catch { /* ignore */ }
    this._cleanupLocal();
    try { await client?.leave(); } catch { /* ignore */ }
    try { await rtm?.logout(); } catch { /* ignore */ }
    if (mic) this._emit('mic', { enabled: true });
    this._emit('avatar', { expected: false, track: null });
    this._reset();
  }

  _cleanupLocal() {
    noiseSuppression.detach();
    try { this.mic?.stop(); this.mic?.close(); } catch { /* ignore */ }
    this.mic = null;
  }

  _emitAgent() {
    let uiState = 'idle';
    if (this.status === 'starting') uiState = 'connecting';
    else if (this.status === 'live') uiState = mapAgentUiState(this);
    this._emit('agent', { uiState });
  }

  _issue(message, tone = 'warning') { this._emit('issue', { message, tone }); }

  _setStatus(status, extra = {}) {
    this.status = status;
    this._emit('status', { status, ...extra });
  }

  _emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
}

function micError(err) {
  const code = err?.code || err?.name || '';
  const msg = String(err?.message || '');
  if (code === 'PERMISSION_DENIED' || code === 'NotAllowedError' || /permission/i.test(msg)) {
    return new Error('Microphone access is blocked. Allow it from the address bar (and macOS Privacy & Security → Microphone), then try again.');
  }
  if (code === 'DEVICE_NOT_FOUND' || code === 'NotFoundError') return new Error('No microphone found. Connect one and try again.');
  if (code === 'NOT_READABLE' || code === 'NotReadableError') return new Error('The microphone is in use by another app.');
  return new Error(`Microphone error: ${msg || code}`);
}
