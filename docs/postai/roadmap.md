# PostAI Evolution Roadmap

## Phase Overview

```
┌──────────────────────────────────────────────────────────────────┐
│ P0: Foundation Architecture (Completed)                          │
│ - Domain contracts, state machine, DAG planner, 8 core tools     │
│ - Session isolation, zero-secret governance, test harness        │
└────────────────────────────────┬─────────────────────────────────┘
                                 │
┌────────────────────────────────▼─────────────────────────────────┐
│ P1A: AI Tool-Calling Core (Completed)                            │
│ - Vertex AI / Gemini function-calling loop                      │
│ - Whitelisted P1A tools (discover_schema, semantic, rels)       │
│ - Bounded loop, context builder, zero-secret prompt grounding    │
└────────────────────────────────┬─────────────────────────────────┘
                                 │
┌────────────────────────────────▼─────────────────────────────────┐
│ P1B: Sidebar Conversational UI & Streaming                       │
│ - Google Sheets Sidebar Chat Panel                               │
│ - Real-time streaming & tool invocation progress chips           │
│ - Artifact rendering & "Open in Report Builder" integration     │
└────────────────────────────────┬─────────────────────────────────┘
                                 │
┌────────────────────────────────▼─────────────────────────────────┐
│ P2: Report Authoring & Guided Query Execution                    │
│ - Enable build_report_spec, validate_report_spec, preview_report │
│ - Governed execution & native Google Sheets output               │
└────────────────────────────────┬─────────────────────────────────┘
                                 │
┌────────────────────────────────▼─────────────────────────────────┐
│ P3: Multi-Step Dashboard Generation                              │
│ - Multi-widget layout planner & KPI grid generation              │
│ - Coordinated chart styling and automated sheet layout engine    │
└────────────────────────────────┬─────────────────────────────────┘
                                 │
┌────────────────────────────────▼─────────────────────────────────┐
│ P4: Proactive Intelligence & Scheduled Insights                  │
│ - Cloud Scheduler briefings, metric drift & anomaly detection    │
└──────────────────────────────────────────────────────────────────┘
```

## Detailed Milestones

### Phase P0: Foundation Architecture (Completed)
- [x] Shared PostAI contracts (`packages/shared/src/postai.ts`).
- [x] Backend Orchestrator & 9-state lifecycle machine (`postai-orchestrator.ts`).
- [x] Directed Acyclic Graph (DAG) plan builder and cycle validator (`postai-plan.ts`).
- [x] In-memory owner-isolated session store (`postai-session.ts`).
- [x] Governed tool registry with 8 core tools (`postai-tools.ts`).
- [x] High-level service facade (`postai-service.ts`).
- [x] Comprehensive documentation suite in `docs/postai/`.
- [x] Comprehensive unit and integration test suite (`tests/postai-foundation.test.ts`).

### Phase P1A: AI Tool-Calling Core (Completed)
- [x] Implement Gemini / Vertex AI function-calling bridge (`chatWithTools` in `VertexAiProvider`).
- [x] PostAI Context Builder with grounded `SemanticProfile` and zero-secret prompt protection (`postai-context.ts`).
- [x] Autonomous agent loop with P1A tool whitelisting and max iteration limits (`postai-agent.ts`).
- [x] Authenticated chat endpoint `POST /api/v1/postai/chat` (`routes.ts`, `server.ts`).
- [x] Comprehensive agent test suite (`tests/postai-agent.test.ts`).
- [x] Phase P1A documentation (`docs/postai/p1a-agent-loop.md`).

### Phase P1B: Sidebar Conversational UI & Streaming (Next)
- [ ] Google Sheets Sidebar chat panel.
- [ ] Tool execution chips showing active tool invocations.
- [ ] Artifact visualization cards (Discovered Schema, Semantic Model).
- [ ] Apps Script bridge function `callPostAiChatFromSidebar()`.

### Phase P2: Report Authoring & Guided Query Execution
- [ ] Enable `build_report_spec`, `validate_report_spec`, `preview_report`, `execute_report`, `create_report_sheet` in agent tool loop.
- [ ] Bidirectional sync: "Open in Report Builder" and "Ask AI to Modify".
- [ ] Autonomous relationship exploration and validation.

### Phase P3: Multi-Step Dashboard Generation
- [ ] Multi-widget layout planner compiling `DASHBOARD` artifacts.
- [ ] Apps Script dashboard builder constructing multi-widget Google Sheets.
- [ ] Coordinated chart coloring and KPI styling.

### Phase P4: Proactive Intelligence & Scheduled Insights
- [ ] Cloud Scheduler integration for autonomous daily/weekly briefing generation.
- [ ] Metric drift and anomaly detection algorithms.
- [ ] Executive commentary generation.
