# Roadmap

Each phase requires explicit approval before it starts.

| Phase | Scope | Status |
|---|---|---|
| **1. Foundation** | Premium studio UI, design system, Node server, IPEVO camera (select, preview, capture, errors), docs | ✅ Done |
| **2. Agora Conversational AI** | RTC join, agent lifecycle (cascading ARES → OpenAI/Gemini → Murf), voice, interruptions, live transcripts, session state | ✅ Built, pending baseline + voice test |
| **3. Visual intelligence** | Snapshot → Gemini/OpenAI, textbook question extraction, handwriting/maths steps, exact step checking, structured observations into agent context (`/think`), auto-sync | ✅ Built, pending manual test |
| **4. AI teaching board** (Excalidraw, D27) | 4.0 spike ✅ · 4.1 board + layout + demos ✅ · 4.2 Aria drives the board (voice-synced) ✅ · 4.3 notebook on the board ✅ · 4.4 subject packs ✅ | ✅ Built (live tests ongoing) |
| **5. Anam avatar** | Avatar via ConvoAI (AnamAvatar), picture-in-picture over the board, lip-synced audio | ✅ Done (live tested) |
| **6. Learning memory** (local SQLite, D36) | 6.1 store + session recording ✅ · 6.2 summaries, misconceptions, memory in Aria's prompt ✅ · 6.3 progress panel ✅ · 6.4 adaptive practice ✅ | ✅ Built (live checks ongoing) |

## Later camera intelligence (P3+)
Event-driven observation triggers: student request, step completion, meaningful frame change (canvas diff), agent request, question reference.
