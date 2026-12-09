# Aria — AI Learning Companion · Technical Architecture

**Built on:** Agora Conversational AI, RTC, RTM

---

## 1. Solution overview

Aria is a real-time voice AI teacher for school students (Classes 1–12, all subjects). She listens, sees the student's notebook through a document camera, and teaches step by step on a live whiteboard.

| Use case | What the student does |
|---|---|
| Learn a topic | Asks by voice; Aria explains in small steps while writing on the board |
| Check homework | Shows the notebook; Aria finds the wrong step, circles it, and guides the fix |
| Practise | Gets 3 verified practice problems on a weak skill, run by voice and board |
| Continue later | Aria remembers past sessions, skills and repeated mistakes |

| Key capability | How |
|---|---|
| Natural voice conversation | ARES ASR → OpenAI LLM → Murf TTS, ~1 s replies, barge-in |
| English, Hindi, Hinglish | ARES `en-IN,hi-IN`; Aria mirrors the student's language |
| Live whiteboard in sync with speech | `[board {...}]` tags inside the reply, skipped by TTS, drawn by the browser |
| Notebook understanding | Gemini vision + exact maths checker, injected into the agent via `/think` |
| Intelligent Auto-Sync | Background page reads after writing stops → near-instant checks |
| Video teacher | Anam lip-synced avatar |
| Personalisation | Teaching style, language, speaking speed; learning memory (SQLite) |

---

## 2. System architecture

```mermaid
flowchart LR
  subgraph B["Browser (vanilla JS)"]
    MIC["Mic + AINS<br/>AEC/ANS/AGC"]
    CAM["Document camera"]
    TK["ConvoAI client toolkit<br/>transcript · state · metrics"]
    BS["BoardSync"]
    WB["Whiteboard<br/>(Excalidraw)"]
    VC["Vision controller<br/>intent · Auto-Sync"]
  end

  subgraph A["Agora Conversational AI (cloud)"]
    ASR["ARES ASR<br/>en-IN,hi-IN · VAD · SAL"]
    LLM["OpenAI gpt-6-sol<br/>(BYOK)"]
    TTS["Murf FALCON<br/>skip [ ] tags"]
    AV["Anam avatar"]
    ASR --> LLM --> TTS --> AV
  end

  subgraph S["Node.js server (EC2)"]
    API["Agent API<br/>prompt · prefs · memory"]
    VIS["Vision API"]
    GEM["Gemini 3.6 Flash"]
    MC["Exact maths check"]
    DB[("SQLite<br/>learning memory")]
  end

  RTC(("Agora RTC")) 
  RTM(("Agora RTM"))

  MIC -- audio --> RTC --> ASR
  AV -- video + voice --> RTC --> B
  LLM -- transcript --> RTM --> TK --> BS --> WB
  TK --> VC
  CAM --> VC -- frame --> VIS --> GEM --> MC
  MC -- "/think (observation text)" --> LLM
  B -- start / stop / prefs --> API -- "join · update" --> A
  API <--> DB
```

**Design principle:** the server is never in the speech path. Agora runs the full voice pipeline; the server configures the agent, reads images and injects text context.

---

## 3. End-to-end workflow

### 3.1 Session initialization

```mermaid
sequenceDiagram
  participant B as Browser
  participant S as Node server
  participant A as Agora ConvoAI
  B->>S: GET /api/agora/token (RTC+RTM)
  B->>S: POST /api/agent/start {grade, prefs, intent, student_id}
  S->>S: Build prompt (Class, style, language, memory, greeting)
  S->>A: POST /join (ASR, LLM, TTS, avatar, turn detection, SAL)
  A-->>S: agent_id
  B->>A: Join RTC channel, subscribe RTM
  A-->>B: Greeting (voice + avatar video)
```

### 3.2 Voice interaction and whiteboard sync

```mermaid
sequenceDiagram
  participant St as Student
  participant A as Agora ConvoAI
  participant B as Browser (BoardSync)
  St->>A: Speech (RTC)
  A->>A: ARES → end of turn (640 ms silence)
  A->>A: LLM reply: "Subtract 5 from both sides. [board {math 2x=10}]"
  A-->>St: Murf speaks text only (tags skipped) + Anam video
  A-->>B: Full transcript incl. tags (RTM)
  B->>B: Per finished sentence → apply its tags → draw on board
```

| Sync rule | Effect |
|---|---|
| Tags follow the sentence they belong to | Board updates as that sentence is spoken |
| Incremental, offset-based parsing | Nothing drawn twice; partial tags wait |
| Interrupted turn | Transcript is truncated where Aria stopped → later tags not drawn |
| Spoken maths without a tag | Detected and written as a maths line anyway |

### 3.3 Document camera, vision processing and Auto-Sync

```mermaid
sequenceDiagram
  participant St as Student
  participant B as Browser (Vision controller)
  participant S as Node server
  participant G as Gemini
  participant A as Agora ConvoAI
  Note over B: Auto-Sync: page changed + still 2 s
  B->>S: POST /api/vision/observe (prefetch)
  S->>G: Frame + perception prompt
  G-->>S: JSON: question, steps, positions, error
  S->>S: Exact maths re-check (overrides model)
  S-->>B: Observation cached (not sent to Aria)
  St->>A: "Can you check my work?"
  A-->>St: "Sure, let me take a look."
  B->>S: Deliver cached observation (or capture + analyse now)
  S->>A: /think "[NOTEBOOK OBSERVATION …]"
  B->>B: Crop question + working onto board (step1, step2…)
  A-->>St: Feedback (voice) + [board circle/tick/note] tags
```

| Step | Component | Detail |
|---|---|---|
| Trigger | Vision controller | Student phrase match (EN + Hinglish) or Aria's "let me take a look" |
| Capture | Browser | Frame from document camera (JPEG) |
| Analyse | Gemini 3.6 Flash | Structured JSON: problem, working lines, bounding boxes, likely mistake |
| Verify | `math-check.js` | Linear equations and arithmetic recomputed exactly |
| Inject | Agora `/think` | Listening → reply now; speaking → queued until she finishes |
| Visualise | BoardSync | Notebook crops on board; Aria annotates them by id/part |
| Auto-Sync | Change detector | Re-reads only after meaningful change + 2 s stillness → instant answer |

---

## 4. Technology stack

| Layer | Technology | Responsibility |
|---|---|---|
| Frontend | Vanilla JS, HTML, CSS | Studio UI, settings, progress, presenter mode |
| Whiteboard | Excalidraw (sealed bundle), MathJax | Board rendering, LaTeX maths, templates (graphs, geometry, circuits…) |
| Real-time media | Agora RTC Web SDK | Student audio up; avatar video + voice down |
| Messaging | Agora RTM | Transcript, agent state, metrics, errors |
| Client toolkit | Agora ConvoAI toolkit | Transcript and agent-state events |
| Noise | Agora AI Noise Suppression (SOFT, low latency) | Cleaner audio into ASR |
| Agent orchestration | Agora Conversational AI (agora-agents SDK) | Join/stop, `/think`, live config update |
| ASR | Agora ARES `en-IN,hi-IN` | Speech-to-text, subject keywords, VAD turn detection, SAL speaker lock |
| LLM | OpenAI `gpt-6-sol` (BYOK, reasoning low) | Teaching replies + board tags |
| TTS | Murf FALCON (Anisha, en-IN, 24 kHz) | Aria's voice; skips `[ ]` board tags |
| Avatar | Anam | Lip-synced video teacher |
| Vision AI | Google Gemini 3.6 Flash | Notebook/textbook perception |
| Backend | Node.js 22 (no framework) | Agent config, vision API, memory, practice |
| Memory | SQLite (`node:sqlite`) | Summaries, skills, misconceptions, preferences |
| Summaries / practice | Gemini (JSON mode) | End-of-session summary, practice problem sets |

| Key agent settings | Value |
|---|---|
| Turn detection | VAD: barge-in 160 ms, end of speech 640 ms |
| SAL | `locking` (blocks other voices and Aria's own echo) |
| Audio scenario | `default` |
| LLM context | `max_history` 32, greeting and failure messages |
| Live updates | Teaching style/language via `session.update` (system messages) |

---

## 5. Deployment architecture

```mermaid
flowchart LR
  U["Student browser"] -- HTTPS --> N["nginx + TLS"]
  subgraph EC2["AWS EC2 (Mumbai)"]
    N --> APP["Node.js app :3000<br/>systemd service"]
    APP --> DB[("SQLite<br/>/var/lib/learning-companion")]
    BK["Nightly backup<br/>(VACUUM INTO)"] --> DB
  end
  APP --> AG["Agora REST<br/>(ConvoAI)"]
  APP --> GM["Gemini API"]
  AG --> OA["OpenAI"]
  AG --> MU["Murf"]
  AG --> AN["Anam"]
  U <-- "RTC / RTM" --> AGN["Agora SD-RTN"]
```

| Item | Detail |
|---|---|
| Hosting | Single AWS EC2 instance (Mumbai), Ubuntu |
| Entry point | nginx reverse proxy, HTTPS (certbot); Node bound to 127.0.0.1 |
| Process | systemd (auto-restart, starts on boot) |
| Secrets | `/etc/learning-companion/env` (root-only); never in git or the browser |
| Data | SQLite on EBS; nightly backups (14 kept) + EBS snapshots |
| Media path | Browser ↔ Agora SD-RTN directly (not through EC2) |
| External dependencies | Agora (ConvoAI, RTC, RTM, ARES), OpenAI, Murf, Anam, Google Gemini |
| Privacy | No audio/video recorded; camera frames not stored; memory is per device |
