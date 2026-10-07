# PostAI Execution Model & Plan Resolution

## 1. Dual Execution Modes

PostAI provides two complementary execution modes:
1. **Interactive Conversational Agent Loop (`PostAIAgent`)**:
   - Single or multi-turn conversational interface.
   - LLM dynamically decides when to invoke discovery tools (`discover_schema`, `get_semantic_catalog`, `get_relationships`).
   - Bounded by `MAX_AGENT_ITERATIONS = 5`.
2. **Deterministic DAG Plan Orchestrator (`PostAIOrchestrator`)**:
   - Multi-step structured analytical plans.
   - Deterministic dependency resolution and cycle checking.
   - Explicit human-in-the-loop approval gates.

---

## 2. Declarative Plan Representation
Analytical tasks in PostAI are planned as Directed Acyclic Graphs (DAGs) of discrete steps.

```typescript
export type PostAIStep = {
  id: string;
  stepNumber: number;
  title: string;
  description: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  dependencies: string[];
  state: "pending" | "running" | "completed" | "failed" | "skipped" | "awaiting_approval";
  requiresApproval: boolean;
  result?: unknown;
  error?: string;
  artifactIds?: string[];
};
```

---

## 3. Dependency Resolution Algorithm
The orchestrator resolves steps iteratively:
1. `validatePlanDAG()` verifies:
   - Unique step IDs and numbers.
   - All `dependencies` reference existing prior step IDs.
   - No cyclical dependency graphs exist (DFS cycle detection).
2. `getNextExecutableSteps()` selects all steps where `state === 'pending'` and all referenced `dependencies` are in `'completed'` state.
3. Steps are executed in parallel or sequence, updating states to `'running'` then `'completed'` or `'failed'`.

---

## 4. Error Handling & Rollback
- PostAI steps are read-only and idempotent.
- If a step fails, the orchestrator updates the step to `'failed'`, logs the safe diagnostic error, sets the overall plan state to `'failed'`, and immediately transitions to `FAILED`.
- Since all database operations occur in `BEGIN READ ONLY` transactions with automatic rollback on error, no partial database corruption is possible.
