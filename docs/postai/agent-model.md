# PostAI Agent Model & Lifecycle State Machine

## 1. Lifecycle State Machine

The PostAI Orchestrator transitions through a deterministic, 9-state lifecycle:

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> UNDERSTANDING : User message received
    UNDERSTANDING --> DISCOVERING : Requires schema/semantic context
    DISCOVERING --> PLANNING : Context gathered
    UNDERSTANDING --> PLANNING : Direct query/analysis
    PLANNING --> AWAITING_APPROVAL : Step requires human gate
    AWAITING_APPROVAL --> EXECUTING : Approved by user
    PLANNING --> EXECUTING : Auto-approved / Safe step
    EXECUTING --> VALIDATING : All steps executed
    EXECUTING --> FAILED : Step error / Timeout
    VALIDATING --> COMPLETED : Output artifacts verified
    VALIDATING --> FAILED : Verification failed
    COMPLETED --> IDLE : Ready for next user interaction
    FAILED --> IDLE : User reviews error / retries
```

## 2. State Descriptions

| State | Description |
|---|---|
| `IDLE` | Workspace is ready and awaiting user input or trigger. |
| `UNDERSTANDING` | Parsing user intent, entity references, time windows, and target questions. |
| `DISCOVERING` | Tool-driven inspection of physical schema, entity fields, and relationship paths. |
| `PLANNING` | Building an acyclic multi-step execution DAG with dependency links. |
| `AWAITING_APPROVAL` | Paused at a human-in-the-loop gate (e.g. sheet write, expensive query). |
| `EXECUTING` | Running governed tool steps sequentially or in topological dependency order. |
| `VALIDATING` | Verifying output datasets, row counts, and compilation integrity. |
| `COMPLETED` | Successfully produced all artifacts and delivered summary to the user. |
| `FAILED` | Plan encountered an unrecoverable validation error or execution failure. |

## 3. Human-in-the-Loop Governance

Certain actions carry side effects or high database resource costs:
- Writing data or native charts to a Google Sheet (`create_report_sheet`).
- Large-volume full data export (`execute_report` with high row limits).

When such a step is encountered:
1. Orchestrator sets step state to `awaiting_approval`.
2. Overall orchestrator state transitions to `AWAITING_APPROVAL`.
3. Execution pauses and persists plan state to `PostAISessionStore`.
4. User reviews the plan details in the Sidebar UI and clicks "Approve".
5. Calling `approvePlan()` transitions the plan to `approved`, allowing execution to proceed.
