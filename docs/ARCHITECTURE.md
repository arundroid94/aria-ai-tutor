# Architecture

## Use case (source of truth)
1. **Student learning.** A Class 8–10 student studies maths at home under an IPEVO document camera, so Aria can see what the student is reading and writing.
2. **Real-time AI teacher.** Aria is a voice teacher (Agora ConvoAI + Anam avatar). She looks at the textbook and handwriting when needed, keeps session context, and uses the Agora Whiteboard for equations, diagrams and explanations.
3. **Collaborative learning.** The student writes only in the physical notebook; the whiteboard is Aria's teaching surface only. The loop is attempt → observe → understand → hint (voice + whiteboard) → correct → verify, in one continuous session.

## Target system

```
┌──────────────────────────── Browser (vanilla JS, ES modules) ────────────────────────────┐
│  Studio UI ── Whiteboard adapter (P4) ── Avatar view (P5) ── Transcript / context panels  │
│      │                 ▲                        ▲                     ▲                   │
│  Camera layer (P1) ────┼── snapshots ──┐        │                     │                   │
│      │                 │               │        │                     │                   │
│  Agora RTC client (P2) ◄──── voice / avatar video / transcripts (RTC + data stream)       │
└──────┼─────────────────┼───────────────┼────────┼─────────────────────┼───────────────────┘
       │ REST            │ teaching      │ POST   │                     │
       ▼                 │ actions       ▼ image  │                     │
┌───────────────────── Node.js server (single process) ──────────────────────────────────┐
│ routes/ ── Agent lifecycle (P2) ── Learning orchestrator (P3) ── Visual reasoning (P3)   │
│            Agora ConvoAI REST       session context, hints,      Gemini | OpenAI adapter │
│            token issuance           teaching-action planner      structured observations │
│                                     Learning memory (P6, SQLite)                          │
└──────────────────────────────────────────────────────────────────────────────────────────┘
       │                                                    │
  Agora Conversational AI Engine (ASR → LLM → TTS, Anam avatar)   Gemini / OpenAI APIs
```

**Key principle:** real-time voice is never blocked by vision. Snapshots are analysed asynchronously, and the results go into the session context the agent's LLM reads from.

## Phase 1 modules (implemented)

| Module | File | Responsibility |
|---|---|---|
| Server | `server.js` | node:http, routes `/api/*`, static files, security headers |
| Config | `services/config.js` | Loads `.env` natively. `publicConfig()` returns non-secret flags only |
| HTTP helpers | `services/http.js` | JSON, static serving (traversal-safe), CSP |
| Camera layer | `public/js/camera.js` | `CameraController` (EventTarget): enumerate, start with a resolution fallback ladder, IPEVO auto-select, hot-plug / track-ended handling, full-res canvas capture |
| Camera helpers | `public/js/camera-utils.js` | Pure functions: constraints, device choice, error copy (unit tested) |
| Camera panel | `components/camera-panel.js` | Binds the controller to the DOM: overlays per state, device selects, rotation, presets, shutter |
| Captures | `components/captures.js` | In-memory gallery (max 24, object URLs revoked), lightbox, download |
| Avatar | `components/avatar.js` | Agent visual states: idle, connecting, listening, thinking, speaking, disconnected |
| Settings | `components/settings.js` | Drawer, state preview, system info |
| App | `public/js/app.js` | Wiring, layout focus (board ⇄ camera), tabs, health polling, shortcuts |

### Camera state machine

`idle → requesting → live`, with `requesting → error` on failure. `live → disconnected` happens on track end or device removal. `disconnected → live` happens automatically when the same device reappears. `stop()` always returns to `idle`.

### Layout

CSS grid areas: `main | avatar / camera / context`. `data-focus="camera"` on `.app` swaps camera and board **without moving DOM nodes**, so the video stream is never interrupted. Panels use container queries to adapt (the board compacts when docked in the side column).

## Phase 2 — Conversational AI (implemented)

Source: the official [agent-quickstart-nextjs](https://github.com/AgoraIO-Conversational-AI/agent-quickstart-nextjs), ported to plain JS. Same **cascading** shape as the quickstart, with these vendors:

| Stage | Vendor (`agora-agents` class) | Notes |
|---|---|---|
| ASR | Agora ARES (`AresSTT`) | Language from `turnDetection.language` (`ASR_LANGUAGE`), plus maths keywords |
| LLM | OpenAI (`OpenAI`, default) or Gemini (`Gemini`) by `LLM_PROVIDER` | BYOK. `inputModalities: ['text','image']` so camera snapshots can be sent in Phase 3 |
| TTS | Murf (`MurfTTS`) | FALCON, 24 kHz, `wss://global.api.murf.ai/v1/speech/stream-input` |

The pipeline was chosen over MLLM because only the cascading LLM accepts image input, and avatars require cascading (see DECISIONS D16).

```
Browser                                   Node server                         Agora Cloud
───────                                   ───────────                         ───────────
Start session ─► GET /api/agora/token ──► buildTokenWithRtm(uid, channel)
               ├► POST /api/agent/start ─► Agent.withStt(ARES).withLlm(OpenAI|Gemini) ─► ConvoAI agent joins channel
               │                            .withTts(Murf)…start()              (uid 123456)
               └► RTM login + subscribe(channel)
RTC join + publish mic ◄────────────── audio ──────────────────────────────►
AgoraVoiceAI (toolkit) ◄── transcripts / agent state / metrics / errors over RTM
End session ─► POST /api/agent/stop ─► client.stopAgent(id)  (idempotent) ; RTC leave ; RTM logout
```

### Copy map (quickstart → this app)

| Quickstart source | Destination | Adaptation |
|---|---|---|
| `app/api/generate-agora-token/route.ts` | `services/agora.js#buildUserToken`, `GET /api/agora/token` | Same `buildTokenWithRtm`, 1h TTL; also returns `appId`, `agentUid` |
| `app/api/invite-agent/route.ts` | `services/agora.js#startAgent`, `POST /api/agent/start` | Same `AgoraClient` (App ID + Certificate), `enable_rtm`, `data_channel: rtm`, `enable_error_message`, `enable_metrics`, `audio_scenario: chorus`, `remoteUids: [student]`, `idleTimeout: 30`, `expiresIn: 1h`, quickstart VAD (end-of-speech 640 ms). Vendors swapped per the Agora model docs: `AresSTT`, `OpenAI`/`Gemini` (BYOK, text+image), `MurfTTS` |
| `app/api/stop-conversation/route.ts` | `services/agora.js#stopAgent`, `POST /api/agent/stop` | Same idempotent 404 / "already shutting down" handling |
| `lib/agora.ts` (`DEFAULT_AGENT_UID`) | `services/config.js#AGENT_UID` | Served to the client with the token |
| `components/LandingPage.tsx` | `public/js/voice/voice-session.js#start/stop` | Token → (agent invite ∥ RTM login/subscribe) → conversation; stop agent → RTM logout |
| `components/ConversationComponent.tsx` | `public/js/voice/voice-session.js` | RTC client, `ENABLE_AUDIO_PTS`, join/publish, `AgoraVoiceAI` events, agent presence by UID, mic mute via `setEnabled`, token renewal |
| `lib/conversation.ts` | `public/js/voice/transcript-utils.js` | uid "0" remap, spacing, timestamp, split history/live, state mapping |
| React UI (transcript panel, visualizer) | `components/transcript.js`, `components/avatar.js`, `components/session-controls.js` | Re-implemented in the studio design system |

Browser SDKs are served from `node_modules` via an allowlisted `/vendor/*` route and lazy-loaded on first session start (`voice/sdk-loader.js`).

## Phase 3 — Visual intelligence (implemented)

```
Student says "check my second step"          Notebook settles after writing (auto-sync, silent)
        │ (finished ASR turn → intent.js)              │ (change-detector.js: 32×24 signatures, no AI)
        ▼                                              ▼
VisionController ── fresh cached observation? ──yes──► POST /api/vision/deliver ─┐
        │ no                                                                      │
        ▼                                                                         │
grab frame (≤1600 px JPEG) ─► POST /api/vision/observe ─► provider (Gemini | OpenAI vision, JSON)
                                     │                    ─► normalize ─► math-check (exact algebra)
                                     │                    ─► session-context (per agent, last 8)
                                     └─ mode=request ───────────────────────────────────────────┤
                                                                                                ▼
                                       agentSession.think(text)  (REST /think: listening → interrupt,
                                       thinking/speaking → append)  → Aria responds with ONE hint
```

- **Perception vs judgement:** the vision model only transcribes (`services/vision/prompt.js`). Correctness comes from `services/math-check.js`, a linear-equation parser and solver that compares every step's solution set with the problem. It finds the first wrong step and any errors carried forward from it. Problems it can't parse are reported as "unsupported", never guessed.
- **Delivery to Aria:** the `/think` custom instruction is injected as user input with a `[NOTEBOOK OBSERVATION…]` prefix (`session-context.js#buildObservationMessage`). The prompt tells Aria to say "let me take a look" and wait for the observation, never mention the system, and never reveal the private reference answer.
- **Privacy of the answer:** the browser receives the observation without `mathCheck.solution` (`routes/vision.js#toClientObservation`).
- **Cost control:** no continuous inference. A vision call happens only on an explicit request (voice intent, Look button / L, "Ask Aria" on a capture) or on an auto-sync pre-read, which runs only during a live session after a settled change and at most every 12 s. Auto-sync can be turned off in Settings.

| Module | File |
|---|---|
| Intent detection (EN + Hinglish) | `public/js/vision/intent.js` |
| Local change detection | `public/js/vision/change-detector.js`, `camera.js#signature` |
| Orchestration | `public/js/vision/vision-controller.js` |
| Vision tab UI | `public/js/components/vision-panel.js` |
| Provider adapters (REST, no SDK) | `services/vision/providers.js` |
| Normalise + exact check | `services/vision/normalize.js`, `services/math-check.js` |
| Session context + Aria messages | `services/session-context.js` |
| Routes | `routes/vision.js` |

## Phase 4 — AI teaching board (4.1 implemented)
```
teaching ops (demo lessons now, AI orchestrator in 4.2)
   │  ops.js — content + intent only, never coordinates; validated against board ids
   ▼
TeachingBoard (teaching-board.js)
   ├─ builders: question (text | TeX | image crop), math (MathJax SVG, parts via \cssId),
   │            text / hint, diagram (Mermaid flowchart → native shapes), table
   ├─ annotations: highlight / circle / box / note / arrow — on an object, a maths part,
   │               a text substring, a diagram node, a table cell or a region of an image
   ├─ layout.js — sections stack downward; main column (= aligned derivations); notes column;
   │              no overlaps (unit tested + runtime check)
   ├─ fade-in + camera follow (newest ~620 units of the section kept in view)
   ▼
sealed engine /vendor/excalidraw/board.js (Excalidraw + React inside; vanilla facade)
```
- `components/lesson-board.js` mounts it in the lesson panel (static preview stays as fallback), adds the demo-lesson menu, clear button and narration caption.
- `demo-player.js` paces steps by estimated speech time; in 4.2 Aria's real speech drives the same steps.
- `/lab/board.html` keeps the engine feasibility checks (developer only).

## Extension points for later phases

- **P2:** add `routes/agent.js` (start/stop agent via the Agora ConvoAI REST API, issue RTC tokens) and `public/js/rtc.js`. The avatar `setState()` and the transcript pane are ready to bind.
- **P3:** add `services/vision/{gemini,openai}.js` behind one `analyzeImage()` adapter chosen by `AI_PROVIDER`. The capture object already carries a `Blob` plus metadata.
- **P4:** add `public/js/whiteboard/` with an adapter that executes `{action, payload}` teaching actions.
- **P5:** replace the `.orb` with the avatar video track inside `#avatar-stage`.
- **CSP:** extend `services/http.js` with Agora/Anam hosts when SDKs are added.
