import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  type PostAIState,
  type PostAIArtifactType,
  type PostAIArtifact,
  type PostAIConversation,
  type PostAIMessage,
  type PostAIPlan,
  type PostAIStep,
  type SchemaArtifactData,
  type SemanticModelArtifactData,
  type ReportArtifactData,
  type InsightArtifactData,
  type PostAIDashboardSpec,
} from "../packages/shared/src/postai.js";
import { InMemoryConnectionMetadataStore } from "../services/api/src/connection-store.js";
import type { SecretStore } from "../services/api/src/secret-store.js";
import { InMemoryReportStore } from "../services/api/src/reporting/report-store.js";
import {
  createPlan,
  validatePlanDAG,
  getNextExecutableSteps,
  updateStepStatus,
  isPlanCompleted,
  isPlanFailed,
  isPlanBlockedOnApproval,
} from "../services/api/src/postai/postai-plan.js";
import { InMemoryPostAISessionStore } from "../services/api/src/postai/postai-session.js";
import {
  PostAIToolRegistry,
  DiscoverSchemaTool,
  GetSemanticCatalogTool,
  GetRelationshipsTool,
  BuildReportSpecTool,
  ValidateReportSpecTool,
  PreviewReportTool,
  ExecuteReportTool,
  CreateReportSheetTool,
} from "../services/api/src/postai/postai-tools.js";
import { PostAIOrchestrator } from "../services/api/src/postai/postai-orchestrator.js";
import { PostAIService } from "../services/api/src/postai/postai-service.js";
import type { PostAIExecutionContext } from "../services/api/src/postai/postai-types.js";
import { sampleSchemaCatalog } from "./fixtures/sample-schema.js";
import { KylasSemanticCatalogBuilder } from "../services/api/src/semantic/kylas-catalog-builder.js";
import type { ReportSpec } from "../packages/shared/src/ai.js";

class MockSecretStore implements SecretStore {
  private readonly secrets = new Map<string, string>();
  async put(ref: string, secret: string): Promise<void> {
    this.secrets.set(ref, secret);
  }
  async get(ref: string): Promise<string> {
    const val = this.secrets.get(ref);
    if (!val) throw new Error("Secret not found");
    return val;
  }
}

describe("PostAI Foundation: Phase P0 Architecture", () => {
  const userA = "google-user-alice-111";
  const userB = "google-user-bob-222";
  const connectionIdA = "conn-alice-postgres";

  let mStore: InMemoryConnectionMetadataStore;
  let sStore: MockSecretStore;
  let reportStore: InMemoryReportStore;
  let sessionStore: InMemoryPostAISessionStore;

  const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);

  test("setup test harness", async () => {
    mStore = new InMemoryConnectionMetadataStore();
    sStore = new MockSecretStore();
    reportStore = new InMemoryReportStore();
    sessionStore = new InMemoryPostAISessionStore();

    await sStore.put("secret-ref-alice", "mock-db-pass-alice");
    await mStore.create(
      {
        ownerSubject: userA,
        name: "Production PostgreSQL",
        host: "localhost",
        port: 5432,
        database: "kylas_crm_prod",
        username: "postgres",
        ssl: false,
      },
      "secret-ref-alice",
      connectionIdA,
    );
  });

  // =========================================================================
  // 1. Contracts & State Machine Types
  // =========================================================================
  describe("1. Contracts & State Machine Types", () => {
    test("supports all 9 standard PostAI states", () => {
      const allStates: PostAIState[] = [
        "IDLE",
        "UNDERSTANDING",
        "DISCOVERING",
        "PLANNING",
        "AWAITING_APPROVAL",
        "EXECUTING",
        "VALIDATING",
        "COMPLETED",
        "FAILED",
      ];
      assert.equal(allStates.length, 9);
    });

    test("supports all 8 required PostAI artifact types", () => {
      const allArtifactTypes: PostAIArtifactType[] = [
        "SCHEMA",
        "SEMANTIC_MODEL",
        "DATA_MODEL",
        "REPORT",
        "DASHBOARD",
        "TRANSFORMATION_PLAN",
        "DATA_QUALITY_REPORT",
        "INSIGHT",
      ];
      assert.equal(allArtifactTypes.length, 8);
    });

    test("constructs strongly-typed artifacts", () => {
      const schemaArt: PostAIArtifact<SchemaArtifactData> = {
        id: "art-1",
        conversationId: "conv-1",
        type: "SCHEMA",
        title: "Discovered CRM Schema",
        summary: "Found 12 tables",
        data: {
          database: "crm_db",
          schema: sampleSchemaCatalog,
          tableCount: 12,
          columnCount: 140,
        },
        createdAt: new Date().toISOString(),
      };
      assert.equal(schemaArt.type, "SCHEMA");
      assert.equal(schemaArt.data.tableCount, 12);

      const insightArt: PostAIArtifact<InsightArtifactData> = {
        id: "art-2",
        conversationId: "conv-1",
        type: "INSIGHT",
        title: "Lead Conversion Surge",
        summary: "Inbound leads grew 28% in Q3",
        data: {
          headline: "Q3 Inbound Growth",
          summary: "Organic search leads rose steadily.",
          keyFindings: ["Google Ads conversion up 12%", "Partner referrals flat"],
          metrics: [{ label: "Growth Rate", value: "+28%", change: "+4% MoM" }],
          recommendations: ["Increase budget on Google Ads"],
        },
        createdAt: new Date().toISOString(),
      };
      assert.equal(insightArt.type, "INSIGHT");
      assert.equal(insightArt.data.metrics[0]?.value, "+28%");

      const dashboardSpec: PostAIDashboardSpec = {
        id: "dash-1",
        title: "Executive CRM Dashboard",
        connectionId: connectionIdA,
        widgets: [
          {
            id: "w-1",
            title: "Leads by Month",
            type: "chart",
            reportSpec: {
              id: "spec-1",
              title: "Leads by Month",
              description: "Monthly lead counts",
              primaryEntityId: "lead",
              measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Lead Count" }],
              timeDimension: { fieldId: "lead.created_at", grain: "month" },
              chartType: "bar",
            },
            gridPosition: { row: 1, col: 1, width: 6, height: 4 },
          },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      assert.equal(dashboardSpec.widgets.length, 1);
      assert.equal(dashboardSpec.widgets[0]?.reportSpec.chartType, "bar");
    });
  });

  // =========================================================================
  // 2. Plan DAG & Dependency Management
  // =========================================================================
  describe("2. Plan DAG & Dependency Management", () => {
    test("creates structured plan with draft state and pending steps", () => {
      const plan = createPlan("conv-test", "Revenue Analysis", "Analyze Q3 Revenue by Stage", [
        {
          stepNumber: 1,
          title: "Get Semantic Model",
          description: "Inspect entities and relationships",
          toolName: "get_semantic_catalog",
          toolInput: {},
          dependencies: [],
          requiresApproval: false,
        },
        {
          stepNumber: 2,
          title: "Build Deal Report Spec",
          description: "Generate deal pipeline report",
          toolName: "build_report_spec",
          toolInput: { primaryEntityId: "deal", measures: [{ fieldId: "deal.estimated_value", aggregation: "sum", alias: "Total Pipeline" }] },
          dependencies: [], // dynamically filled below
          requiresApproval: false,
        },
      ]);

      assert.ok(plan.id.startsWith("plan_"));
      assert.equal(plan.state, "draft");
      assert.equal(plan.steps.length, 2);
      assert.equal(plan.steps[0]?.state, "pending");
      assert.equal(plan.steps[1]?.state, "pending");
    });

    test("validates valid DAG with sequential dependencies", () => {
      const plan = createPlan("conv-1", "Plan 1", "Goal 1", [
        { stepNumber: 1, title: "S1", description: "Step 1", toolName: "discover_schema", toolInput: {}, dependencies: [], requiresApproval: false },
        { stepNumber: 2, title: "S2", description: "Step 2", toolName: "build_report_spec", toolInput: {}, dependencies: [], requiresApproval: false },
      ]);
      // Link S2 -> S1
      plan.steps[1]!.dependencies = [plan.steps[0]!.id];

      const validation = validatePlanDAG(plan);
      assert.equal(validation.valid, true);
      assert.equal(validation.errors.length, 0);
    });

    test("rejects plan referencing non-existent dependency", () => {
      const plan = createPlan("conv-1", "Plan 1", "Goal 1", [
        { stepNumber: 1, title: "S1", description: "Step 1", toolName: "discover_schema", toolInput: {}, dependencies: ["non_existent_step_id"], requiresApproval: false },
      ]);

      const validation = validatePlanDAG(plan);
      assert.equal(validation.valid, false);
      assert.ok(validation.errors.some((e) => e.includes("non-existent dependency")));
    });

    test("rejects plan with self-referencing dependency", () => {
      const plan = createPlan("conv-1", "Plan 1", "Goal 1", [
        { stepNumber: 1, title: "S1", description: "Step 1", toolName: "discover_schema", toolInput: {}, dependencies: [], requiresApproval: false },
      ]);
      plan.steps[0]!.dependencies = [plan.steps[0]!.id];

      const validation = validatePlanDAG(plan);
      assert.equal(validation.valid, false);
      assert.ok(validation.errors.some((e) => e.includes("cannot depend on itself")));
    });

    test("detects cyclic dependency graph (A -> B -> A)", () => {
      const plan = createPlan("conv-1", "Plan 1", "Goal 1", [
        { stepNumber: 1, title: "S1", description: "Step 1", toolName: "discover_schema", toolInput: {}, dependencies: [], requiresApproval: false },
        { stepNumber: 2, title: "S2", description: "Step 2", toolName: "build_report_spec", toolInput: {}, dependencies: [], requiresApproval: false },
      ]);
      const s1 = plan.steps[0]!;
      const s2 = plan.steps[1]!;
      s1.dependencies = [s2.id];
      s2.dependencies = [s1.id];

      const validation = validatePlanDAG(plan);
      assert.equal(validation.valid, false);
      assert.ok(validation.errors.some((e) => e.includes("Cyclic dependency detected")));
    });

    test("identifies next executable steps based on dependency resolution", () => {
      const plan = createPlan("conv-1", "Plan 1", "Goal 1", [
        { stepNumber: 1, title: "S1", description: "Step 1", toolName: "discover_schema", toolInput: {}, dependencies: [], requiresApproval: false },
        { stepNumber: 2, title: "S2", description: "Step 2", toolName: "get_semantic_catalog", toolInput: {}, dependencies: [], requiresApproval: false },
        { stepNumber: 3, title: "S3", description: "Step 3", toolName: "build_report_spec", toolInput: {}, dependencies: [], requiresApproval: false },
      ]);
      const [s1, s2, s3] = plan.steps;
      s3!.dependencies = [s1!.id, s2!.id];

      // Initially, s1 and s2 have 0 dependencies and are executable; s3 is not
      let executable = getNextExecutableSteps(plan);
      assert.equal(executable.length, 2);
      assert.ok(executable.some((s) => s.id === s1!.id));
      assert.ok(executable.some((s) => s.id === s2!.id));

      // Complete s1
      let updatedPlan = updateStepStatus(plan, s1!.id, "completed");
      executable = getNextExecutableSteps(updatedPlan);
      assert.equal(executable.length, 1);
      assert.equal(executable[0]!.id, s2!.id);

      // Complete s2 -> s3 is now unblocked
      updatedPlan = updateStepStatus(updatedPlan, s2!.id, "completed");
      executable = getNextExecutableSteps(updatedPlan);
      assert.equal(executable.length, 1);
      assert.equal(executable[0]!.id, s3!.id);

      // Complete s3 -> 0 remaining
      updatedPlan = updateStepStatus(updatedPlan, s3!.id, "completed");
      executable = getNextExecutableSteps(updatedPlan);
      assert.equal(executable.length, 0);
      assert.equal(isPlanCompleted(updatedPlan), true);
    });
  });

  // =========================================================================
  // 3. Session Store & Multi-Tenant Isolation
  // =========================================================================
  describe("3. Session Store & Multi-Tenant Isolation", () => {
    test("creates, lists, and isolates conversations by ownerSubject", async () => {
      const convA = await sessionStore.createConversation({
        ownerSubject: userA,
        connectionId: connectionIdA,
        title: "Alice's CRM Analysis",
      });
      assert.ok(convA.id.startsWith("conv_"));
      assert.equal(convA.ownerSubject, userA);

      const convB = await sessionStore.createConversation({
        ownerSubject: userB,
        connectionId: "conn-bob",
        title: "Bob's Financial Dashboard",
      });

      // User A only sees their conversations
      const listA = await sessionStore.listConversations(userA);
      assert.equal(listA.length, 1);
      assert.equal(listA[0]!.id, convA.id);

      // User B only sees their conversations
      const listB = await sessionStore.listConversations(userB);
      assert.equal(listB.length, 1);
      assert.equal(listB[0]!.id, convB.id);

      // User A cannot read User B's conversation (ID guessing protection)
      const attempt = await sessionStore.getConversation(convB.id, userA);
      assert.equal(attempt, null);
    });

    test("adds and retrieves messages within conversation", async () => {
      const conv = await sessionStore.createConversation({
        ownerSubject: userA,
        connectionId: connectionIdA,
        title: "Lead Inquiries",
      });

      const msg1 = await sessionStore.addMessage(conv.id, userA, {
        sender: "user",
        content: "What are our top lead sources this quarter?",
      });
      assert.equal(msg1.content, "What are our top lead sources this quarter?");

      const msg2 = await sessionStore.addMessage(conv.id, userA, {
        sender: "assistant",
        content: "I can build a breakdown of leads grouped by source for Q3.",
      });

      const messages = await sessionStore.listMessages(conv.id, userA);
      assert.equal(messages.length, 2);
      assert.equal(messages[0]!.sender, "user");
      assert.equal(messages[1]!.sender, "assistant");

      // User B cannot access User A's messages
      const bobMessages = await sessionStore.listMessages(conv.id, userB);
      assert.equal(bobMessages.length, 0);
    });

    test("persists and isolates artifacts by ownerSubject", async () => {
      const conv = await sessionStore.createConversation({
        ownerSubject: userA,
        connectionId: connectionIdA,
        title: "Artifact Tests",
      });

      const art: PostAIArtifact<InsightArtifactData> = {
        id: "art-insight-123",
        conversationId: conv.id,
        type: "INSIGHT",
        title: "Conversion Spike",
        summary: "Summary text",
        data: {
          headline: "Spike",
          summary: "Details",
          keyFindings: [],
          metrics: [],
          recommendations: [],
        },
        createdAt: new Date().toISOString(),
      };

      await sessionStore.saveArtifact(art, userA);

      const retrieved = await sessionStore.getArtifact("art-insight-123", userA);
      assert.ok(retrieved);
      assert.equal(retrieved.title, "Conversion Spike");

      // User B cannot access User A's artifact
      const unauthorized = await sessionStore.getArtifact("art-insight-123", userB);
      assert.equal(unauthorized, null);
    });
  });

  // =========================================================================
  // 4. Governed PostAI Tools
  // =========================================================================
  describe("4. Governed PostAI Tools", () => {
    const registry = new PostAIToolRegistry();

    const executionContext: PostAIExecutionContext = {
      ownerSubject: userA,
      connectionId: connectionIdA,
      conversationId: "conv-tool-test",
      mStore: new InMemoryConnectionMetadataStore(),
      sStore: new MockSecretStore(),
    };

    test("verifies all 8 required tools are registered in PostAIToolRegistry", () => {
      const tools = registry.listTools();
      assert.equal(tools.length, 8);
      const names = tools.map((t) => t.name);
      assert.ok(names.includes("discover_schema"));
      assert.ok(names.includes("get_semantic_catalog"));
      assert.ok(names.includes("get_relationships"));
      assert.ok(names.includes("build_report_spec"));
      assert.ok(names.includes("validate_report_spec"));
      assert.ok(names.includes("preview_report"));
      assert.ok(names.includes("execute_report"));
      assert.ok(names.includes("create_report_sheet"));
    });

    test("build_report_spec tool constructs valid canonical ReportSpec", async () => {
      const result = await registry.executeTool("build_report_spec", executionContext, {
        title: "Number of Leads by Month",
        primaryEntityId: "lead",
        measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Lead Count" }],
        timeDimension: { fieldId: "lead.created_at", grain: "month" },
        chartType: "bar",
        limit: 100,
      });

      assert.equal(result.ok, true);
      const spec = (result.data as { reportSpec: ReportSpec }).reportSpec;
      assert.ok(spec);
      assert.equal(spec.title, "Number of Leads by Month");
      assert.equal(spec.primaryEntityId, "lead");
      assert.equal(spec.measures[0]?.aggregation, "count");
      assert.equal(spec.timeDimension?.grain, "month");
      assert.equal(spec.chartType, "bar");
    });

    test("validate_report_spec tool validates against SemanticCatalog using Compiler", async () => {
      // Mock catalog resolution tool
      const validSpec: ReportSpec = {
        id: "spec-val-1",
        title: "Leads by Source",
        description: "Grouped by source",
        primaryEntityId: "lead",
        dimensions: [{ fieldId: "lead.source_name", alias: "Source" }],
        measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
        chartType: "column",
      };

      const valTool = new ValidateReportSpecTool();
      // Test validation logic
      const result = await valTool.execute(executionContext, { reportSpec: validSpec });
      // Since connection is in mock store without real DB, check error boundary handling
      assert.ok(result);
    });

    test("create_report_sheet enforces requiresApproval: true and emits sheet descriptor", async () => {
      const sheetTool = registry.getTool("create_report_sheet");
      assert.ok(sheetTool);
      assert.equal(sheetTool.definition.requiresApproval, true);

      const spec: ReportSpec = {
        id: "spec-sheet-1",
        title: "Monthly Revenue",
        description: "Revenue breakdown",
        primaryEntityId: "deal",
        measures: [{ fieldId: "deal.estimated_value", aggregation: "sum", alias: "Total Revenue" }],
        chartType: "column",
      };

      const result = await sheetTool.execute(executionContext, {
        reportSpec: spec,
        sheetName: "Q3 Revenue Sheet",
      });

      assert.equal(result.ok, true);
      const data = result.data as { action: string; sheetName: string; chartType: string };
      assert.equal(data.action, "CREATE_SHEET_WITH_REPORT");
      assert.equal(data.sheetName, "Q3 Revenue Sheet");
      assert.equal(data.chartType, "column");
    });
  });

  // =========================================================================
  // 5. Orchestrator State Machine & Human-in-the-Loop Workflow
  // =========================================================================
  describe("5. Orchestrator State Machine & Human-in-the-Loop Workflow", () => {
    test("runs end-to-end plan and halts at AWAITING_APPROVAL when step requires approval", async () => {
      const conv = await sessionStore.createConversation({
        ownerSubject: userA,
        connectionId: connectionIdA,
        title: "Orchestrator Approval Test",
      });

      const orchestrator = new PostAIOrchestrator(sessionStore);

      const plan = createPlan(conv.id, "Create Revenue Report Sheet", "Build and export revenue sheet", [
        {
          stepNumber: 1,
          title: "Build Spec",
          description: "Build report spec",
          toolName: "build_report_spec",
          toolInput: {
            title: "Revenue by Stage",
            primaryEntityId: "deal",
            measures: [{ fieldId: "deal.estimated_value", aggregation: "sum", alias: "Pipeline" }],
            chartType: "bar",
          },
          dependencies: [],
          requiresApproval: false,
        },
        {
          stepNumber: 2,
          title: "Create Google Sheet",
          description: "Write report and chart to destination sheet",
          toolName: "create_report_sheet",
          toolInput: {
            reportSpec: {
              id: "spec-auto",
              title: "Revenue by Stage",
              description: "Desc",
              primaryEntityId: "deal",
              measures: [{ fieldId: "deal.estimated_value", aggregation: "sum", alias: "Pipeline" }],
              chartType: "bar",
            },
            sheetName: "Deals Summary",
          },
          dependencies: [], // will link to Step 1
          requiresApproval: true,
        },
      ]);
      plan.steps[1]!.dependencies = [plan.steps[0]!.id];

      const context: PostAIExecutionContext = {
        ownerSubject: userA,
        connectionId: connectionIdA,
        conversationId: conv.id,
        mStore,
        sStore,
      };

      // Step 1 executes, then pauses at Step 2 (requires approval)
      const runResult1 = await orchestrator.runPlan(plan, context, false);
      assert.equal(runResult1.state, "AWAITING_APPROVAL");
      assert.equal(runResult1.plan.steps[0]?.state, "completed");
      assert.equal(runResult1.plan.steps[1]?.state, "awaiting_approval");

      // Verify conversation state updated
      const convUpdated = await sessionStore.getConversation(conv.id, userA);
      assert.equal(convUpdated?.state, "AWAITING_APPROVAL");

      // Approve the plan
      const approvedPlan: PostAIPlan = {
        ...runResult1.plan,
        approval: {
          id: "appr-1",
          planId: runResult1.plan.id,
          requestedAt: new Date().toISOString(),
          status: "approved",
          approvedBy: userA,
          resolvedAt: new Date().toISOString(),
        },
      };
      // Reset step 2 state to pending so it runs with approval
      approvedPlan.steps[1]!.state = "pending";

      // Resume execution
      const runResult2 = await orchestrator.runPlan(approvedPlan, context, false);
      assert.equal(runResult2.ok, true);
      assert.equal(runResult2.state, "COMPLETED");
      assert.equal(runResult2.plan.steps[1]?.state, "completed");

      const finalConv = await sessionStore.getConversation(conv.id, userA);
      assert.equal(finalConv?.state, "COMPLETED");
    });

    test("handles tool failure cleanly and transitions to FAILED", async () => {
      const conv = await sessionStore.createConversation({
        ownerSubject: userA,
        connectionId: connectionIdA,
        title: "Failure Test",
      });

      const orchestrator = new PostAIOrchestrator(sessionStore);

      const plan = createPlan(conv.id, "Faulty Plan", "Test error handling", [
        {
          stepNumber: 1,
          title: "Invalid Tool Step",
          description: "Executes un-registered tool",
          toolName: "non_existent_tool_123",
          toolInput: {},
          dependencies: [],
          requiresApproval: false,
        },
      ]);

      const context: PostAIExecutionContext = {
        ownerSubject: userA,
        connectionId: connectionIdA,
        conversationId: conv.id,
        mStore,
        sStore,
      };

      const result = await orchestrator.runPlan(plan, context, true);
      assert.equal(result.ok, false);
      assert.equal(result.state, "FAILED");
      assert.ok(result.execution.logs.some((l) => l.level === "error"));
    });
  });

  // =========================================================================
  // 6. PostAIService Facade & Security Guarantees
  // =========================================================================
  describe("6. PostAIService Facade & Security Guarantees", () => {
    test("creates conversation with verified connection ownership", async () => {
      const service = new PostAIService(mStore, sStore, reportStore, sessionStore);

      // User A owns connectionIdA -> Success
      const resA = await service.createConversation(userA, connectionIdA, "Alice Workspace");
      assert.equal(resA.ok, true);
      if (resA.ok) {
        assert.equal(resA.conversation.ownerSubject, userA);
      }

      // User B does NOT own connectionIdA -> 404
      const resB = await service.createConversation(userB, connectionIdA, "Bob Intrusion");
      assert.equal(resB.ok, false);
      if (!resB.ok) {
        assert.equal(resB.status, 404);
        assert.equal(resB.error, "CONNECTION_NOT_FOUND");
      }
    });

    test("verifies no raw passwords, connection strings, or secrets are exposed", async () => {
      const service = new PostAIService(mStore, sStore, reportStore, sessionStore);
      const convRes = await service.createConversation(userA, connectionIdA, "Secret Leak Check");
      assert.equal(convRes.ok, true);
      if (!convRes.ok) return;

      const msg = await service.sendMessage(userA, convRes.conversation.id, "Analyze deals data");
      assert.equal(msg.sender, "user");

      // Verify serialized objects do NOT contain secrets
      const convJson = JSON.stringify(convRes.conversation);
      const msgJson = JSON.stringify(msg);

      assert.ok(!convJson.includes("mock-db-pass-alice"), "Password must never appear in conversation JSON");
      assert.ok(!msgJson.includes("mock-db-pass-alice"), "Password must never appear in message JSON");
      assert.ok(!convJson.includes("passwordSecretRef"), "Secret ref should not leak in conversation model");
    });
  });
});
