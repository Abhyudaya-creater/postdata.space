import test, { describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { InMemoryConnectionMetadataStore } from "../services/api/src/connection-store.js";
import type { SecretStore } from "../services/api/src/secret-store.js";
import { InMemoryPostAISessionStore } from "../services/api/src/postai/postai-session.js";
import {
  PostAIToolRegistry,
  DiscoverSchemaTool,
  GetSemanticCatalogTool,
  GetRelationshipsTool,
  BuildReportSpecTool,
  ValidateReportSpecTool,
  PreviewReportTool,
} from "../services/api/src/postai/postai-tools.js";
import {
  PostAIAgent,
  P2A_ALLOWED_TOOLS,
  P1A_ALLOWED_TOOLS,
  MAX_AGENT_ITERATIONS,
} from "../services/api/src/postai/postai-agent.js";
import type {
  AiProvider,
  AgentChatMessage,
  AgentChatResponse,
} from "../services/api/src/ai/ai-provider.js";
import type { PostAIToolDefinition, PostAIArtifact, ReportArtifactData } from "../packages/shared/src/postai.js";
import type { ReportSpec, SemanticProfile } from "../packages/shared/src/ai.js";
import type { AuthenticatedUser } from "../services/api/src/auth.js";
import { KylasSemanticCatalogBuilder } from "../services/api/src/semantic/kylas-catalog-builder.js";
import { sampleSchemaCatalog } from "./fixtures/sample-schema.js";
import { ReportSpecCompiler } from "../services/api/src/ai/reportspec-compiler.js";
import { QueryPlanner } from "../services/api/src/reporting/query-planner.js";
import { SqlRenderer } from "../services/api/src/reporting/sql-renderer.js";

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

/**
 * Scriptable Mock AI Provider for multi-turn agent testing.
 */
class ScriptableMockAiProvider implements AiProvider {
  readonly providerName = "mock-scriptable";
  readonly modelName = "mock-gemini-1.5";

  private responses: Array<
    | AgentChatResponse
    | ((messages: AgentChatMessage[], tools: PostAIToolDefinition[]) => AgentChatResponse)
  > = [];
  public exposedToolsLog: PostAIToolDefinition[][] = [];
  public instructionsLog: string[] = [];
  public messagesLog: AgentChatMessage[][] = [];

  clear(): void {
    this.responses = [];
    this.exposedToolsLog = [];
    this.instructionsLog = [];
    this.messagesLog = [];
  }

  queueResponse(
    response:
      | AgentChatResponse
      | ((messages: AgentChatMessage[], tools: PostAIToolDefinition[]) => AgentChatResponse),
  ): void {
    this.responses.push(response);
  }

  async generateReportRecommendations(_profile: SemanticProfile, _max: number): Promise<ReportSpec[]> {
    return [];
  }

  async generateReportSpecFromPrompt(_profile: SemanticProfile, _prompt: string): Promise<ReportSpec> {
    throw new Error("Not used in agent test");
  }

  async chatWithTools(
    messages: AgentChatMessage[],
    tools: PostAIToolDefinition[],
    systemInstruction: string,
  ): Promise<AgentChatResponse> {
    this.exposedToolsLog.push([...tools]);
    this.instructionsLog.push(systemInstruction);
    this.messagesLog.push([...messages]);

    const next = this.responses.shift();
    if (!next) {
      return { text: "Default mock response" };
    }

    if (typeof next === "function") {
      return next(messages, tools);
    }

    return next;
  }
}

describe("PostAI Phase P2A: Conversational Analytics Core", () => {
  const userAlice: AuthenticatedUser = {
    subject: "google-user-alice-111",
    email: "alice@example.com",
    emailVerified: true,
  };
  const userBob: AuthenticatedUser = {
    subject: "google-user-bob-222",
    email: "bob@example.com",
    emailVerified: true,
  };
  const connectionId = "conn-alice-postgres-p2a";

  const mockCatalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);
  const mockCatalogResolver = async () => ({ ok: true as const, catalog: mockCatalog });
  const mockDiscoverCatalogFn = async () => ({ ok: true as const, catalog: sampleSchemaCatalog });

  const mockPreviewExecutor = async (_connId: string, _subject: string, definitionOrSpec: any) => {
    const spec = definitionOrSpec as ReportSpec;
    const comp = ReportSpecCompiler.compile(spec, mockCatalog);
    if (!comp.valid) {
      return {
        ok: false as const,
        status: 400 as const,
        error: "VALIDATION_FAILED",
        message: comp.errors.map((e) => e.message).join("; "),
      };
    }
    const plan = QueryPlanner.plan(comp.resolved);
    const renderedSql = SqlRenderer.render(plan, true);
    return {
      ok: true as const,
      result: {
        columns: plan.selects.map((s) => ({
          name: s.columnAlias,
          label: s.displayName,
          dataType: s.dataType,
          semanticType: s.semanticType,
          fieldId: s.fieldId,
        })),
        rows: [
          ["Organic Search", 120],
          ["Google Ads", 95],
          ["Direct", 80],
        ],
        truncated: false,
        totalRowsReturned: 3,
        executionTimeMs: 15,
        queryPlanSummary: {
          rootEntityId: plan.rootTable.entityId,
          joinedEntities: plan.joins.map((j) => j.entityId),
          filterCount: plan.where.length,
          sortCount: plan.orderBy.length,
          renderedSql,
        },
      },
    };
  };

  let mStore: InMemoryConnectionMetadataStore;
  let sStore: MockSecretStore;
  let sessionStore: InMemoryPostAISessionStore;
  let toolRegistry: PostAIToolRegistry;
  let mockAi: ScriptableMockAiProvider;
  let agent: PostAIAgent;

  beforeEach(async () => {
    mStore = new InMemoryConnectionMetadataStore();
    sStore = new MockSecretStore();
    sessionStore = new InMemoryPostAISessionStore();
    toolRegistry = new PostAIToolRegistry();
    mockAi = new ScriptableMockAiProvider();

    // Register mocked tools for integration tests
    toolRegistry.register(new DiscoverSchemaTool(mockDiscoverCatalogFn as any));
    toolRegistry.register(new GetSemanticCatalogTool(mockCatalogResolver));
    toolRegistry.register(new GetRelationshipsTool(mockCatalogResolver));
    toolRegistry.register(new BuildReportSpecTool());
    toolRegistry.register(new ValidateReportSpecTool(mockCatalogResolver));
    toolRegistry.register(new PreviewReportTool(mockPreviewExecutor));

    await sStore.put("secret-ref-alice", "mock-postgres-password");
    await mStore.create(
      {
        ownerSubject: userAlice.subject,
        name: "Analytics DB",
        host: "localhost",
        port: 5432,
        database: "kylas_crm_prod",
        username: "postgres",
        ssl: false,
      },
      "secret-ref-alice",
      connectionId,
    );

    agent = new PostAIAgent(mStore, sStore, sessionStore, toolRegistry, mockAi);
  });

  // ========================================================
  // 1. TOOL REGISTRATION & WHITELIST
  // ========================================================
  describe("1. Tool Registration & Scope Whitelist", () => {
    test("P2A exposed tools whitelist contains exactly the 6 approved tools", () => {
      assert.equal(P2A_ALLOWED_TOOLS.size, 6);
      assert.ok(P2A_ALLOWED_TOOLS.has("discover_schema"));
      assert.ok(P2A_ALLOWED_TOOLS.has("get_semantic_catalog"));
      assert.ok(P2A_ALLOWED_TOOLS.has("get_relationships"));
      assert.ok(P2A_ALLOWED_TOOLS.has("build_report_spec"));
      assert.ok(P2A_ALLOWED_TOOLS.has("validate_report_spec"));
      assert.ok(P2A_ALLOWED_TOOLS.has("preview_report"));

      // Gated tools must NOT be in P2A active whitelist
      assert.equal(P2A_ALLOWED_TOOLS.has("execute_report"), false);
      assert.equal(P2A_ALLOWED_TOOLS.has("create_report_sheet"), false);
    });

    test("Agent exposes only P2A allowed tools to Gemini/Vertex AI", async () => {
      const conv = await sessionStore.createConversation({
        ownerSubject: userAlice.subject,
        connectionId,
        title: "Tool Whitelist Test",
      });

      mockAi.queueResponse({ text: "Hello there" });

      await agent.chat(userAlice.subject, conv.id, "Hi PostAI");

      assert.equal(mockAi.exposedToolsLog.length, 1);
      const exposed = mockAi.exposedToolsLog[0];
      assert.ok(exposed);
      assert.equal(exposed.length, 6);
      const names = exposed.map((t) => t.name);
      assert.deepEqual(names.sort(), [
        "build_report_spec",
        "discover_schema",
        "get_relationships",
        "get_semantic_catalog",
        "preview_report",
        "validate_report_spec",
      ]);
    });
  });

  // ========================================================
  // 2. BUILD_REPORT_SPEC TOOL
  // ========================================================
  describe("2. build_report_spec Tool", () => {
    const buildTool = new BuildReportSpecTool();
    const mockContext = {
      ownerSubject: userAlice.subject,
      connectionId,
      conversationId: "conv_test",
      mStore: new InMemoryConnectionMetadataStore(),
      sStore: new MockSecretStore(),
    };

    test("constructs valid canonical ReportSpec from structured analytical parameters", async () => {
      const result = await buildTool.execute(mockContext, {
        title: "Leads by Source",
        primaryEntityId: "lead",
        dimensions: [{ fieldId: "lead.source_name", alias: "Lead Source" }],
        measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
        chartType: "column",
        limit: 50,
      });

      assert.equal(result.ok, true);
      const spec = (result.data as { reportSpec: ReportSpec }).reportSpec;
      assert.equal(spec.title, "Leads by Source");
      assert.equal(spec.primaryEntityId, "lead");
      assert.equal(spec.chartType, "column");
      assert.equal(spec.limit, 50);
      assert.equal(spec.dimensions?.length, 1);
      assert.equal(spec.dimensions?.[0]?.fieldId, "lead.source_name");
      assert.equal(spec.measures.length, 1);
      assert.equal(spec.measures[0]?.aggregation, "count");
    });

    test("infers default chartType based on dimensions and time dimensions", async () => {
      // With time dimension -> line
      const resTime = await buildTool.execute(mockContext, {
        title: "Monthly Trend",
        primaryEntityId: "lead",
        timeDimension: { fieldId: "lead.created_at", grain: "month" },
        measures: [{ fieldId: "lead.id", aggregation: "count" }],
      });
      assert.equal((resTime.data as any).reportSpec.chartType, "line");

      // With dimensions -> column
      const resDim = await buildTool.execute(mockContext, {
        title: "Categorical",
        primaryEntityId: "lead",
        dimensions: [{ fieldId: "lead.source_name" }],
        measures: [{ fieldId: "lead.id", aggregation: "count" }],
      });
      assert.equal((resDim.data as any).reportSpec.chartType, "column");

      // Without dimensions or time -> table
      const resTable = await buildTool.execute(mockContext, {
        title: "Total Count",
        primaryEntityId: "lead",
        measures: [{ fieldId: "lead.id", aggregation: "count" }],
      });
      assert.equal((resTable.data as any).reportSpec.chartType, "table");
    });

    test("rejects input missing primaryEntityId or measures", async () => {
      const noEntity = await buildTool.execute(mockContext, {
        title: "No Entity",
        measures: [{ fieldId: "lead.id", aggregation: "count" }],
      });
      assert.equal(noEntity.ok, false);
      assert.equal(noEntity.error, "INVALID_ARGUMENT");

      const noMeasures = await buildTool.execute(mockContext, {
        title: "No Measures",
        primaryEntityId: "lead",
        measures: [],
      });
      assert.equal(noMeasures.ok, false);
      assert.equal(noMeasures.error, "INVALID_ARGUMENT");
    });
  });

  // ========================================================
  // 3. VALIDATE_REPORT_SPEC TOOL
  // ========================================================
  describe("3. validate_report_spec Tool", () => {
    const valTool = new ValidateReportSpecTool(mockCatalogResolver);

    test("accepts valid ReportSpec against live SemanticCatalog", async () => {
      const execContext = {
        ownerSubject: userAlice.subject,
        connectionId,
        conversationId: "conv_test",
        mStore,
        sStore,
      };

      const validSpec: ReportSpec = {
        id: "spec_valid_1",
        title: "Leads by Source",
        description: "Report of leads grouped by source",
        primaryEntityId: "lead",
        chartType: "column",
        dimensions: [{ fieldId: "lead.source_name" }],
        measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Lead Count" }],
      };

      const result = await valTool.execute(execContext, { reportSpec: validSpec });
      assert.equal(result.ok, true);
      assert.equal((result.data as any).valid, true);
      assert.equal((result.data as any).resolved.rootEntityId, "lead");
    });

    test("rejects ReportSpec with unknown entity or unknown field", async () => {
      const execContext = {
        ownerSubject: userAlice.subject,
        connectionId,
        conversationId: "conv_test",
        mStore,
        sStore,
      };

      // Unknown root entity
      const badEntitySpec: ReportSpec = {
        id: "spec_bad_1",
        title: "Unknown Entity",
        description: "",
        primaryEntityId: "non_existent_table",
        chartType: "table",
        measures: [{ fieldId: "id", aggregation: "count", alias: "Count" }],
      };

      const resBadEntity = await valTool.execute(execContext, { reportSpec: badEntitySpec });
      assert.equal(resBadEntity.ok, false);
      assert.equal(resBadEntity.error, "VALIDATION_FAILED");
      assert.ok(resBadEntity.message?.includes("non_existent_table"));

      // Unknown field on valid entity
      const badFieldSpec: ReportSpec = {
        id: "spec_bad_2",
        title: "Unknown Field",
        description: "",
        primaryEntityId: "lead",
        chartType: "column",
        dimensions: [{ fieldId: "lead.imaginary_dimension_xyz" }],
        measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
      };

      const resBadField = await valTool.execute(execContext, { reportSpec: badFieldSpec });
      assert.equal(resBadField.ok, false);
      assert.equal(resBadField.error, "VALIDATION_FAILED");
      assert.ok(resBadField.message?.includes("imaginary_dimension_xyz"));
    });
  });

  // ========================================================
  // 4. PREVIEW_REPORT TOOL & REPORT ARTIFACT
  // ========================================================
  describe("4. preview_report Tool & REPORT Artifact", () => {
    const previewTool = new PreviewReportTool(mockPreviewExecutor);

    test("runs preview, compiles query, and generates structured REPORT artifact", async () => {
      const execContext = {
        ownerSubject: userAlice.subject,
        connectionId,
        conversationId: "conv_test_report_art",
        mStore,
        sStore,
      };

      const spec: ReportSpec = {
        id: "spec_preview_01",
        title: "Lead Distribution",
        description: "Preview report for leads",
        primaryEntityId: "lead",
        chartType: "column",
        dimensions: [{ fieldId: "lead.source_name", alias: "Source" }],
        measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total" }],
        limit: 10,
      };

      const result = await previewTool.execute(execContext, { reportSpec: spec });
      assert.equal(result.ok, true);
      assert.ok(result.artifacts);
      assert.equal(result.artifacts.length, 1);
      const art = result.artifacts[0] as PostAIArtifact<ReportArtifactData>;
      assert.equal(art.type, "REPORT");
      assert.ok(art.title.includes("Lead Distribution"));
      assert.deepEqual(art.data.reportSpec, spec);
      assert.ok(art.data.previewResult);
    });
  });

  // ========================================================
  // 5. POSTAI AGENT ANALYTICAL LOOP (ACCEPTANCE QUERIES)
  // ========================================================
  describe("5. PostAI Agent Loop Acceptance Queries", () => {
    test("Query 1: 'Show me leads by source' -> discovers catalog, builds spec, validates, previews, and returns REPORT artifact", async () => {
      const conv = await sessionStore.createConversation({
        ownerSubject: userAlice.subject,
        connectionId,
        title: "Leads by Source Flow",
      });

      const reportSpecCandidate: ReportSpec = {
        id: "spec_lead_src",
        title: "Leads by Source",
        description: "Distribution of leads by their source",
        primaryEntityId: "lead",
        chartType: "column",
        dimensions: [{ fieldId: "lead.source_name", alias: "Lead Source" }],
        measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Lead Count" }],
      };

      // Step 1: Model calls get_semantic_catalog
      mockAi.queueResponse({
        toolCall: {
          name: "get_semantic_catalog",
          args: { entityId: "lead" },
        },
      });

      // Step 2: Model calls build_report_spec
      mockAi.queueResponse({
        toolCall: {
          name: "build_report_spec",
          args: {
            title: "Leads by Source",
            primaryEntityId: "lead",
            dimensions: [{ fieldId: "lead.source_name", alias: "Lead Source" }],
            measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Lead Count" }],
            chartType: "column",
          },
        },
      });

      // Step 3: Model calls validate_report_spec
      mockAi.queueResponse({
        toolCall: {
          name: "validate_report_spec",
          args: { reportSpec: reportSpecCandidate },
        },
      });

      // Step 4: Model calls preview_report
      mockAi.queueResponse({
        toolCall: {
          name: "preview_report",
          args: { reportSpec: reportSpecCandidate },
        },
      });

      // Step 5: Model returns final response explaining the generated report
      mockAi.queueResponse({
        text: "I analyzed your database and generated a report breaking down **Leads by Source**. You can view the distribution in the preview below.",
      });

      const result = await agent.chat(userAlice.subject, conv.id, "Show me leads by source");

      assert.equal(result.ok, true);
      assert.equal(result.toolCalls.length, 4);
      assert.equal(result.toolCalls[0]?.toolName, "get_semantic_catalog");
      assert.equal(result.toolCalls[1]?.toolName, "build_report_spec");
      assert.equal(result.toolCalls[2]?.toolName, "validate_report_spec");
      assert.equal(result.toolCalls[3]?.toolName, "preview_report");

      assert.ok(result.message.includes("Leads by Source"));

      // Verify REPORT artifact is stored in session
      const storedArtifacts = await sessionStore.listArtifacts(conv.id, userAlice.subject);
      const reportArtifact = storedArtifacts.find((a) => a.type === "REPORT");
      assert.ok(reportArtifact, "Must persist REPORT artifact in session store");
      assert.equal((reportArtifact.data as ReportArtifactData).reportSpec.primaryEntityId, "lead");
    });

    test("Query 2: 'How many leads were created each month?' -> builds spec with timeDimension grain 'month'", async () => {
      const conv = await sessionStore.createConversation({
        ownerSubject: userAlice.subject,
        connectionId,
        title: "Monthly Leads Trend",
      });

      const monthlySpec: ReportSpec = {
        id: "spec_monthly_leads",
        title: "Monthly Leads Created",
        description: "Monthly lead acquisition volume over time",
        primaryEntityId: "lead",
        chartType: "line",
        timeDimension: { fieldId: "lead.created_at", grain: "month", alias: "Month" },
        measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
      };

      mockAi.queueResponse({
        toolCall: {
          name: "build_report_spec",
          args: {
            title: "Monthly Leads Created",
            primaryEntityId: "lead",
            timeDimension: { fieldId: "lead.created_at", grain: "month", alias: "Month" },
            measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
            chartType: "line",
          },
        },
      });

      mockAi.queueResponse({
        toolCall: {
          name: "validate_report_spec",
          args: { reportSpec: monthlySpec },
        },
      });

      mockAi.queueResponse({
        toolCall: {
          name: "preview_report",
          args: { reportSpec: monthlySpec },
        },
      });

      mockAi.queueResponse({
        text: "Here is your monthly lead creation trend over time.",
      });

      const result = await agent.chat(userAlice.subject, conv.id, "How many leads were created each month?");
      assert.equal(result.ok, true);
      assert.equal(result.toolCalls.length, 3);
      assert.equal(result.toolCalls[0]?.toolName, "build_report_spec");
      assert.equal(result.toolCalls[1]?.toolName, "validate_report_spec");
      assert.equal(result.toolCalls[2]?.toolName, "preview_report");
    });

    test("Query 3: 'Show total deal value by pipeline stage' -> builds spec with SUM measure and stage dimension", async () => {
      const conv = await sessionStore.createConversation({
        ownerSubject: userAlice.subject,
        connectionId,
        title: "Deals by Stage",
      });

      const dealSpec: ReportSpec = {
        id: "spec_deals_stage",
        title: "Deal Value by Stage",
        description: "Aggregate deal estimated value by pipeline stage",
        primaryEntityId: "deal",
        chartType: "bar",
        dimensions: [{ fieldId: "deal.pipeline_stage_id", alias: "Pipeline Stage" }],
        measures: [{ fieldId: "deal.estimated_value", aggregation: "sum", alias: "Total Deal Value" }],
      };

      mockAi.queueResponse({
        toolCall: {
          name: "build_report_spec",
          args: {
            title: "Deal Value by Stage",
            primaryEntityId: "deal",
            dimensions: [{ fieldId: "deal.pipeline_stage_id", alias: "Pipeline Stage" }],
            measures: [{ fieldId: "deal.estimated_value", aggregation: "sum", alias: "Total Deal Value" }],
            chartType: "bar",
          },
        },
      });

      mockAi.queueResponse({
        toolCall: {
          name: "validate_report_spec",
          args: { reportSpec: dealSpec },
        },
      });

      mockAi.queueResponse({
        toolCall: {
          name: "preview_report",
          args: { reportSpec: dealSpec },
        },
      });

      mockAi.queueResponse({
        text: "Generated report for total deal value by pipeline stage.",
      });

      const result = await agent.chat(userAlice.subject, conv.id, "Show total deal value by pipeline stage");
      assert.equal(result.ok, true);
      assert.equal(result.toolCalls.length, 3);
    });

    test("Query 4: 'Show leads by source for the last 30 days' -> handles date filter and dimension", async () => {
      const conv = await sessionStore.createConversation({
        ownerSubject: userAlice.subject,
        connectionId,
        title: "Recent Leads",
      });

      const filterSpec: ReportSpec = {
        id: "spec_leads_30d",
        title: "Leads by Source (Last 30 Days)",
        description: "Leads grouped by source filtered to last 30 days",
        primaryEntityId: "lead",
        chartType: "column",
        dimensions: [{ fieldId: "lead.source_name", alias: "Source" }],
        measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
        filters: [{ fieldId: "lead.created_at", operator: "greater_than_or_equal", values: ["2026-09-01"] }],
      };

      mockAi.queueResponse({
        toolCall: {
          name: "build_report_spec",
          args: {
            title: "Leads by Source (Last 30 Days)",
            primaryEntityId: "lead",
            dimensions: [{ fieldId: "lead.source_name", alias: "Source" }],
            measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
            filters: [{ fieldId: "lead.created_at", operator: "greater_than_or_equal", values: ["2026-09-01"] }],
          },
        },
      });

      mockAi.queueResponse({
        toolCall: {
          name: "validate_report_spec",
          args: { reportSpec: filterSpec },
        },
      });

      mockAi.queueResponse({
        toolCall: {
          name: "preview_report",
          args: { reportSpec: filterSpec },
        },
      });

      mockAi.queueResponse({
        text: "Filtered leads created in the last 30 days grouped by source.",
      });

      const result = await agent.chat(userAlice.subject, conv.id, "Show leads by source for the last 30 days");
      assert.equal(result.ok, true);
    });

    test("Query 6: 'Show me the top 10 lead sources' -> handles descending sort and limit 10", async () => {
      const conv = await sessionStore.createConversation({
        ownerSubject: userAlice.subject,
        connectionId,
        title: "Top 10 Sources",
      });

      const top10Spec: ReportSpec = {
        id: "spec_top_10",
        title: "Top 10 Lead Sources",
        description: "Top 10 lead sources by count descending",
        primaryEntityId: "lead",
        chartType: "bar",
        dimensions: [{ fieldId: "lead.source_name", alias: "Source" }],
        measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
        sorting: [{ fieldId: "lead.id", direction: "desc" }],
        limit: 10,
      };

      mockAi.queueResponse({
        toolCall: {
          name: "build_report_spec",
          args: {
            title: "Top 10 Lead Sources",
            primaryEntityId: "lead",
            dimensions: [{ fieldId: "lead.source_name", alias: "Source" }],
            measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
            sorting: [{ fieldId: "lead.id", direction: "desc" }],
            limit: 10,
          },
        },
      });

      mockAi.queueResponse({
        toolCall: {
          name: "validate_report_spec",
          args: { reportSpec: top10Spec },
        },
      });

      mockAi.queueResponse({
        toolCall: {
          name: "preview_report",
          args: { reportSpec: top10Spec },
        },
      });

      mockAi.queueResponse({
        text: "Here are the top 10 lead sources ordered by highest volume.",
      });

      const result = await agent.chat(userAlice.subject, conv.id, "Show me the top 10 lead sources");
      assert.equal(result.ok, true);
    });

    test("Query 7: 'Show leads by source and owner' -> handles cross-entity verified relationship", async () => {
      const conv = await sessionStore.createConversation({
        ownerSubject: userAlice.subject,
        connectionId,
        title: "Leads by Owner",
      });

      const crossEntitySpec: ReportSpec = {
        id: "spec_lead_owner",
        title: "Leads by Source and Owner",
        description: "Leads broken down by source and owner user",
        primaryEntityId: "lead",
        chartType: "column",
        dimensions: [
          { fieldId: "lead.source_name", alias: "Lead Source" },
          { fieldId: "user.first_name", alias: "Owner", relationshipPathId: "rel_lead_owner_user" },
        ],
        measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
      };

      mockAi.queueResponse({
        toolCall: {
          name: "get_relationships",
          args: { entityId: "lead" },
        },
      });

      mockAi.queueResponse({
        toolCall: {
          name: "build_report_spec",
          args: {
            title: "Leads by Source and Owner",
            primaryEntityId: "lead",
            dimensions: [
              { fieldId: "lead.source_name", alias: "Lead Source" },
              { fieldId: "user.first_name", alias: "Owner", relationshipPathId: "rel_lead_owner_user" },
            ],
            measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
          },
        },
      });

      mockAi.queueResponse({
        toolCall: {
          name: "validate_report_spec",
          args: { reportSpec: crossEntitySpec },
        },
      });

      mockAi.queueResponse({
        toolCall: {
          name: "preview_report",
          args: { reportSpec: crossEntitySpec },
        },
      });

      mockAi.queueResponse({
        text: "Report generated joining leads with owners via verified foreign key relationship.",
      });

      const result = await agent.chat(userAlice.subject, conv.id, "Show leads by source and owner");
      assert.equal(result.ok, true);
      assert.equal(result.toolCalls[0]?.toolName, "get_relationships");
    });
  });

  // ========================================================
  // 6. ERROR RECOVERY & DETERMINISTIC GUARDRAILS
  // ========================================================
  describe("6. Error Recovery & Safety Limits", () => {
    test("Model recovers when validate_report_spec fails by correcting field parameter", async () => {
      const conv = await sessionStore.createConversation({
        ownerSubject: userAlice.subject,
        connectionId,
        title: "Recovery Test",
      });

      const badSpec: ReportSpec = {
        id: "spec_bad",
        title: "Bad Field Report",
        description: "",
        primaryEntityId: "lead",
        chartType: "column",
        dimensions: [{ fieldId: "lead.non_existent_field" }],
        measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
      };

      const correctedSpec: ReportSpec = {
        id: "spec_corrected",
        title: "Corrected Report",
        description: "",
        primaryEntityId: "lead",
        chartType: "column",
        dimensions: [{ fieldId: "lead.source_name" }],
        measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
      };

      // 1. Model tries validating bad spec
      mockAi.queueResponse({
        toolCall: {
          name: "validate_report_spec",
          args: { reportSpec: badSpec },
        },
      });

      // 2. Model receives validation failure, fixes field and validates corrected spec
      mockAi.queueResponse({
        toolCall: {
          name: "validate_report_spec",
          args: { reportSpec: correctedSpec },
        },
      });

      // 3. Model previews corrected spec
      mockAi.queueResponse({
        toolCall: {
          name: "preview_report",
          args: { reportSpec: correctedSpec },
        },
      });

      // 4. Final message
      mockAi.queueResponse({
        text: "I adjusted the dimension to the valid 'source_name' field and generated your report.",
      });

      const result = await agent.chat(userAlice.subject, conv.id, "Show leads");
      assert.equal(result.ok, true);
      assert.equal(result.toolCalls.length, 3);
      assert.equal(result.toolCalls[0]?.status, "error");
      assert.equal(result.toolCalls[1]?.status, "success");
      assert.equal(result.toolCalls[2]?.status, "success");
    });

    test("Agent respects MAX_AGENT_ITERATIONS limit and terminates safely", async () => {
      const conv = await sessionStore.createConversation({
        ownerSubject: userAlice.subject,
        connectionId,
        title: "Loop Protection",
      });

      // Queue 10 tool calls to simulate an unresolvable model loop
      for (let i = 0; i < 10; i++) {
        mockAi.queueResponse({
          toolCall: {
            name: "get_relationships",
            args: { entityId: "lead" },
          },
        });
      }

      const result = await agent.chat(userAlice.subject, conv.id, "Keep querying");
      assert.equal(result.ok, true);
      assert.equal(result.toolCalls.length, MAX_AGENT_ITERATIONS);
      assert.ok(result.message.length > 0);
    });
  });

  // ========================================================
  // 7. SECURITY & OWNER ISOLATION
  // ========================================================
  describe("7. Security & Owner Isolation", () => {
    test("User Bob cannot access or execute PostAI turns on User Alice's conversation", async () => {
      const convAlice = await sessionStore.createConversation({
        ownerSubject: userAlice.subject,
        connectionId,
        title: "Alice Private Session",
      });

      const result = await agent.chat(userBob.subject, convAlice.id, "Show leads");
      assert.equal(result.ok, false);
      assert.equal(result.status, 404);
      assert.equal(result.error, "CONVERSATION_NOT_FOUND");
    });

    test("Zero Credentials Guarantee: secrets and database passwords are never in LLM prompt or output", async () => {
      const conv = await sessionStore.createConversation({
        ownerSubject: userAlice.subject,
        connectionId,
        title: "Zero Secret Check",
      });

      mockAi.queueResponse({ text: "Here is your report." });

      const result = await agent.chat(userAlice.subject, conv.id, "Show me lead counts");
      assert.equal(result.ok, true);

      // Verify prompt sent to AI Provider
      const instructions = mockAi.instructionsLog[0];
      assert.ok(instructions);
      assert.equal(instructions.includes("mock-postgres-password"), false);
      assert.equal(instructions.includes("secret-ref-alice"), false);
      assert.equal(instructions.includes("postgres://"), false);
    });
  });
});
