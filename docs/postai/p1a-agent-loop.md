# PostAI Phase P1A: AI Tool-Calling Core

## 1. Overview & Objectives
Phase P1A establishes the autonomous conversational tool-calling core of PostAI. It bridges Google's Gemini / Vertex AI model directly to Postdata's governed tool registry.

In Phase P1A:
- The model autonomously determines when database discovery is required.
- The model invokes governed tools via function calling.
- Only safe schema and semantic discovery tools (`discover_schema`, `get_semantic_catalog`, `get_relationships`) are exposed.
- Reporting, SQL execution, and sheet modification tools are deliberately withheld until Phase P2.

---

## 2. Agent-Loop Architecture & Data Flow

```
[User Message via POST /api/v1/postai/chat]
                 │
                 ▼
     [PostAIAgent.chat()]
                 │
                 ├── 1. Verify ownerSubject & conversation ownership
                 ├── 2. Verify connection ownership in MetadataStore
                 ├── 3. Build compact grounded SemanticProfile context
                 ├── 4. Filter allowed P1A tools (whitelist)
                 │
                 ▼
┌─────────────────────────────────────────────────────────────┐
│                   Autonomous Tool-Calling Loop              │
│                 (Max 5 iterations per turn)                 │
│                                                             │
│   Gemini 1.5 (Vertex AI)                                    │
│         │                                                   │
│         ├── (Tool Call: "get_semantic_catalog")             │
│         ▼                                                   │
│   PostAIAgent: Validate tool name & args                    │
│         │                                                   │
│         ▼                                                   │
│   PostAIToolRegistry.executeTool()                          │
│         │ (connectionId + ownerSubject)                     │
│         ▼                                                   │
│   Governed PostgreSQL Introspection                         │
│         │                                                   │
│         ▼                                                   │
│   Save Discovered Artifacts to SessionStore                 │
│         │                                                   │
│         ▼                                                   │
│   Feed tool result back to Gemini                           │
│         │                                                   │
│         ▼                                                   │
│   Gemini emits final natural language response              │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
        [Save User & Assistant Messages with Tool Calls]
                               │
                               ▼
               [HTTP 200 Response to Client]
```

---

## 3. Allowed Tools Whitelist (P1A)

| Tool Name | Category | Scope & Purpose |
|---|---|---|
| `discover_schema` | `discovery` | Discovers physical tables and column definitions without exposing credentials. |
| `get_semantic_catalog` | `semantic` | Discovers business entities, dimensions, measures, and relationships. |
| `get_relationships` | `semantic` | Inspects verified join paths between entities from the semantic graph. |

*Note*: The following tools remain registered in the engine but are strictly blocked from the LLM prompt in P1A:
- `build_report_spec` (P2)
- `validate_report_spec` (P2)
- `preview_report` (P2)
- `execute_report` (P2)
- `create_report_sheet` (P2)

---

## 4. Context Strategy & Grounding

To prevent token exhaustion and prompt injection vulnerabilities:
- **No Raw Schema Dumping**: We never dump raw unparsed DDL or entire database catalogues into prompts.
- **Sanitized Semantic Profiles**: Context is grounded using a sanitized `SemanticProfile` containing entity names, grouping dimensions, metric measures, and verified relationships.
- **Artifact Summaries**: Past conversation artifacts (e.g. `[SCHEMA] Discovered 12 tables`) are included as concise summaries.
- **Untrusted Metadata Boundary**: All schema identifiers (table names, comments, labels) are wrapped with explicit system instructions marking them as literal data, never instructions.

---

## 5. Security & Isolation Guarantees

1. **Zero Secret Boundary**: Prompts, messages, tool inputs, and tool outputs operate solely with `connectionId` and `ownerSubject`. Database passwords, connection strings, and Secret Manager references are never injected into the LLM context.
2. **Deterministic Iteration Limits**: Loop execution is capped at `MAX_AGENT_ITERATIONS = 5` to prevent runaway recursive tool calls.
3. **Tool Call Rejection**: If the model attempts to invoke an unauthorized or unknown tool (e.g. `execute_arbitrary_sql`), the agent immediately intercepts the call, records an error, and returns a safe rejection to the model without executing.
4. **Multi-Tenant Isolation**: All operations enforce strict `ownerSubject` isolation on sessions, conversations, and metadata.
