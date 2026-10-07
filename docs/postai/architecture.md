# PostAI Foundation Architecture

## 1. High-Level Architecture

PostAI operates as a high-level orchestration plane sitting above Postdata's existing core reporting engine.

```
┌────────────────────────────────────────────────────────────────────────┐
│                   Google Sheets Sidebar / Workspace UI                 │
│               (Conversational Interface & Report Builder)              │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ OIDC Identity Token
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                     PostAI Control & Orchestration                     │
│  ┌─────────────────────────┐         ┌───────────────────────────────┐ │
│  │   PostAISessionStore    │         │      PostAIOrchestrator       │ │
│  │ (Conversations/Artifacts)│        │   (DAG Plan & State Machine)  │ │
│  └────────────┬────────────┘         └───────────────┬───────────────┘ │
│               │                                      │                 │
│               ├──────────────────────────────────────┤                 │
│               ▼                                      ▼                 │
│  ┌─────────────────────────┐         ┌───────────────────────────────┐ │
│  │       PostAIAgent       │◄───────►│      VertexAiProvider         │ │
│  │ (Tool-Calling Core Loop)│         │     (Gemini 1.5 Flash)        │ │
│  └────────────┬────────────┘         └───────────────────────────────┘ │
│               │                                                        │
│               ▼                                                        │
│       PostAIToolRegistry (P1A Allowed: schema, semantic, rels)         │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │ connectionId + ownerSubject
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                   Postdata Governed Execution Pipeline                 │
│  ┌──────────────────────────────────────────────────────────────────┐  │
│  │ ReportSpecCompiler ──► QueryPlanner ──► SqlRenderer ──► SQLGuard │  │
│  └──────────────────────────────────┬───────────────────────────────┘  │
│                                     ▼                                  │
│                 PostgreSQL Read-Only Transaction ($1, $2, ...)         │
└────────────────────────────────────────────────────────────────────────┘
```

## 2. Key Architectural Invariants

1. **Zero Secret Boundary**: PostAI layers (session stores, orchestrators, tools, message histories, logs, LLM prompts) never ingest, serialize, or transmit PostgreSQL passwords, connection strings, or OAuth secrets.
2. **Owner Isolation**: All sessions, conversations, plans, messages, and artifacts are strictly isolated by `ownerSubject`.
3. **No Direct SQL Generation**: PostAI tools and agents only emit declarative `ReportSpec` objects. SQL generation is exclusively handled by `QueryPlanner` and `SqlRenderer`.
4. **Read-Only Transaction Isolation**: Queries execute inside `BEGIN READ ONLY` transactions with strict `statement_timeout`.
5. **Phase-Gated Tool Access**: In Phase P1A, only safe schema/semantic discovery tools are exposed to the model. Reporting execution tools remain strictly gated until P2.

## 3. Component Hierarchy

- **`packages/shared/src/postai.ts`**: Core domain contracts, lifecycle state machine, artifact models, and tool definitions.
- **`services/api/src/postai/postai-types.ts`**: Backend-specific execution context and storage interfaces.
- **`services/api/src/postai/postai-session.ts`**: Isolated session and conversation storage.
- **`services/api/src/postai/postai-plan.ts`**: Declarative DAG plan builder, cycle detector, and step resolver.
- **`services/api/src/postai/postai-tools.ts`**: Governed tool implementations wrapping database discovery and execution.
- **`services/api/src/postai/postai-context.ts`**: Compact context builder grounding LLM prompts with sanitized `SemanticProfile`.
- **`services/api/src/postai/postai-agent.ts`**: Autonomous conversational tool-calling core loop.
- **`services/api/src/postai/postai-orchestrator.ts`**: State machine managing multi-step DAG plans and human-in-the-loop approvals.
- **`services/api/src/postai/postai-service.ts`**: Top-level API facade orchestrating user requests.
