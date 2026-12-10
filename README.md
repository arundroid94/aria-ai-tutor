# Aria AI Tutor

A real-time **voice AI tutor** built on [Agora Conversational AI](https://docs.agora.io/en/conversational-ai/overview/product-overview). Aria talks with a student, looks at their textbook or notebook through a camera, teaches on a digital whiteboard, remembers past lessons, and, when the student asks, **calls a human tutor** by phone with a short summary of the lesson.

Built with vanilla JavaScript and Node.js (no framework).

## What it does

| Feature | How it works |
|---|---|
| **Voice teacher** | Cascading pipeline: Agora ARES (speech-to-text, English and Hindi) → OpenAI → Murf (text-to-speech). Students can interrupt at any time. |
| **Live avatar** | Anam avatar, lip-synced to Aria's voice, through Conversational AI. Optional. |
| **Sees the student's work** | A document camera or webcam frame goes to a vision model. Aria reads a question or checks handwritten steps, and every algebra step is verified exactly in code. |
| **Teaching whiteboard** | Aria writes equations and draws diagrams on an Excalidraw board while she speaks. |
| **Lesson memory** | Local SQLite file: lesson summaries, recurring mistakes, adaptive practice sets and a progress panel. Memory is used in Aria's next lesson. |
| **Human tutor handoff** (call and briefing only) | The student asks for a person, Aria asks for consent, a short-lived coordinator agent phones the tutor through the Agora PSTN gateway, briefs them and asks "now, later or not at all". The outcome appears in a pop-up and Aria says it aloud. **There is no live tutor session in this recipe** (see [Limitations](#limitations)). |

## Architecture

```
Student browser (RTC + RTM + Agent Client Toolkit)
   │  voice, transcripts, camera frames
   ▼
Node server ── tokens ──► Agora RTC / RTM
   │
   ├─ Aria agent (Conversational AI):  ARES ─► OpenAI ─► Murf ─► Anam avatar
   │
   └─ Human tutor handoff
        1. summary of the lesson (LLM, from the agent history)
        2. outbound call: Agora PSTN gateway ─► SIP trunk ─► tutor's phone
        3. coordinator agent (own channel) briefs the tutor, asks now / later / never
        4. outcome returned to the browser (status poll) and to Aria (/think message)
```

More detail: [ARIA_ARCHITECTURE.md](ARIA_ARCHITECTURE.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Requirements

- **Node.js 22.13+**
- An Agora project with an **App Certificate**, with **RTC, RTM and Conversational AI** enabled
- Desktop Chrome or Edge, a microphone, and optionally a camera

### Keys (set in `.env`, never commit it)

| Variable | Needed for | Required |
|---|---|---|
| `AGORA_APP_ID`, `AGORA_APP_CERTIFICATE` | Tokens and the Conversational AI agent | Yes |
| `OPENAI_API_KEY` (model: `OPENAI_LLM_MODEL`, default `gpt-4o-mini`) | Aria's brain, summaries, handoff briefing | Yes (or Gemini: `LLM_PROVIDER=gemini`, `GEMINI_API_KEY`) |
| `MURF_API_KEY`, `MURF_VOICE_ID` | Aria's voice | Yes |
| `ANAM_API_KEY`, `ANAM_AVATAR_ID` | Live avatar | For the full demo. Without them the app runs voice-only. |
| `GEMINI_API_KEY` | Notebook vision (or set `AI_PROVIDER=openai` to use OpenAI) | Optional |
| `PSTN_AUTH_HEADER`, `PSTN_FROM_NUMBER`, `PSTN_TUTOR_NUMBER`, `VOBIZ_SIP_*` | Human tutor handoff | Only for the handoff. The feature is hidden until all are set. |

ASR needs no key: Agora ARES is built in. Every option is documented in [.env.example](.env.example).

## Quick start

```bash
git clone https://github.com/arundroid94/aria-ai-tutor.git
cd aria-ai-tutor
git checkout recipe-v2     # the tagged version this guide describes
cp .env.example .env      # fill in the keys above
npm install
npm start                 # http://localhost:3000
npm test                  # unit and route tests, never reads .env
```

Open the page, press **Start session**, allow the microphone and talk to Aria.

| Action | How |
|---|---|
| Interrupt Aria | Just talk |
| Let Aria see your page | Say "Can you check my work?", or press the eye button / <kbd>L</kbd> |
| Mute / unmute | Mic button or <kbd>M</kbd> |
| Ask for a human | Say "Can I talk to a tutor?", then confirm |

## Human tutor handoff

The handoff is the optional part that needs a phone path. The recipe calls **one tutor number** that you put in `.env` (`PSTN_TUTOR_NUMBER`), so there is no login, roster or scheduling.

1. **PSTN gateway access.** The Agora PSTN gateway is not enabled for every project. **Contact Agora** to request access for your App ID. You receive an Authorization header value to use as `PSTN_AUTH_HEADER`. Reference: [Agora PSTN docs](https://github.com/AgoraIO-Solutions/pstn-doc#outbound).
2. **A SIP trunk.** Vobiz is used as the example: an outbound trunk and a caller-ID number. Any SIP trunk that the gateway supports works. Put its host, port, transport and credentials in the `VOBIZ_SIP_*` variables.
3. **Fill the `PSTN_*` variables**, restart, and say "I'd like to talk to a tutor" in a lesson.

What happens:

- Aria asks "Shall I call a tutor?" and the browser shows a consent pop-up. The student's microphone is muted while the call is made.
- The server summarises the lesson and dials. A coordinator agent opens with a neutral greeting that contains no student details. It shares the briefing only after the callee replies and its LLM judges that a live person is listening. This is best-effort: the check is LLM-based, so it does not guarantee that a human answered (for example, an answering machine or greeting could be misjudged). The briefing is therefore kept short: the lesson topic, what was covered, where the student is stuck and why they asked. It is generated by an LLM from the lesson transcript, so it can include things the student said. Treat it as information you are comfortable leaving on a voicemail.
- The tutor hears the summary and answers **now**, **later** (with a time) or **declined**. The server hangs up, and the student sees and hears the outcome.
- **No live tutor session.** "Now" is a mock: the pop-up shows a placeholder link (`HANDOVER_JOIN_URL`), and nothing is behind it. The recipe does not connect the student and tutor in a live lesson, and it does not schedule a later one. It ends once the tutor has been briefed and has answered. Building the live session (for example a shared RTC channel) is left to you.

Guards: one active handoff per lesson, 60 s cooldown, 45 s ring timeout, 2 minute call cap, no phone numbers or credentials sent to the browser, and prompt-injection filtering of everything that goes into the briefing.

## Project layout

```
server.js                    node:http server, static files, graceful agent cleanup
routes/                      /api: config, tokens, agent, vision, memory, handover
services/agora.js            Aria agent lifecycle (agora-agents: ARES → LLM → Murf → Anam)
services/teacher-prompt.js   Aria persona, teaching rules, handoff behaviour
services/handover.js         Handoff orchestration (summary, call, coordinator agent, outcome)
services/pstn.js             Agora PSTN gateway client (outbound call, end call)
services/memory/             SQLite store, summaries, practice sets
services/vision/             Frame reading and exact algebra checking
public/js/                   Voice session, UI, board, handoff controller and pop-up
tests/                       node:test suites (136 tests)
```

## Security

- Secrets stay on the server in `.env` (git-ignored). The browser receives only the App ID and a short-lived RTC and RTM token.
- `/api/config` returns booleans about which integrations are configured, never values.
- The tutor's number, the SIP trunk and call IDs are never returned to the browser.
- Input validation, JSON size limit, an allowlist for vendor files, CSP and a restrictive `Permissions-Policy`.

## Limitations

- The human tutor handoff stops at the phone call and briefing. There is **no live tutor session**, no scheduling and no tutor roster: one tutor number from `.env` is called.
- Voicemail and answering-machine detection is best-effort (LLM-based) and not guaranteed.
- Desktop Chrome and Edge only; tuned for English and Hindi/Hinglish.
- Memory is a local SQLite file for one browser profile. There is no login.
- A phone call that is still ringing cannot be cancelled at the gateway; the ring timeout bounds it.

## License

[MIT](LICENSE)
