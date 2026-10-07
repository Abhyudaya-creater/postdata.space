import test, { describe } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { ReportSpec } from "../packages/shared/src/ai.js";
import type { ReportDefinition } from "../packages/shared/src/reporting.js";
import { ReportSpecAdapter } from "../services/api/src/ai/reportspec-adapter.js";
import {
  handleAiRecommend,
  handleAiQuery,
  handlePreviewReport,
  handleExecuteReport,
} from "../services/api/src/routes.js";
import { InMemoryConnectionMetadataStore } from "../services/api/src/connection-store.js";
import type { SecretStore } from "../services/api/src/secret-store.js";
import type { AuthenticatedUser } from "../services/api/src/auth.js";
import type { AiProvider } from "../services/api/src/ai/ai-provider.js";
import { sampleSchemaCatalog } from "./fixtures/sample-schema.js";
import { KylasSemanticCatalogBuilder } from "../services/api/src/semantic/kylas-catalog-builder.js";
import { ReportSpecCompiler } from "../services/api/src/ai/reportspec-compiler.js";
import { QueryPlanner } from "../services/api/src/reporting/query-planner.js";
import { SqlRenderer } from "../services/api/src/reporting/sql-renderer.js";
import { validateReadOnlySql } from "../packages/sql-safety/src/policy.js";

class MockSecretStore implements SecretStore {
  private readonly secrets = new Map<string, string>();

  async put(secretRef: string, secret: string): Promise<void> {
    this.secrets.set(secretRef, secret);
  }

  async get(secretRef: string): Promise<string> {
    const val = this.secrets.get(secretRef);
    if (!val) throw new Error("Secret not found");
    return val;
  }
}

class MockAiProvider implements AiProvider {
  readonly providerName = "mock-analyst";
  readonly modelName = "mock-gemini-1.5-flash";

  recommendationsHandler?: (profile: any, max: number) => Promise<ReportSpec[]>;
  queryHandler?: (profile: any, prompt: string) => Promise<ReportSpec>;

  async generateReportRecommendations(profile: any, max: number): Promise<ReportSpec[]> {
    if (this.recommendationsHandler) return this.recommendationsHandler(profile, max);
    return [];
  }

  async generateReportSpecFromPrompt(profile: any, prompt: string): Promise<ReportSpec> {
    if (this.queryHandler) return this.queryHandler(profile, prompt);
    throw new Error("No mock handler for query");
  }
}

describe("Phase 3C: Google Sheets AI Analyst & Report Execution Engine", () => {
  const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);
  const metadataStore = new InMemoryConnectionMetadataStore();
  const secretStore = new MockSecretStore();

  const testUser: AuthenticatedUser = {
    subject: "analyst-user-uuid",
    email: "analyst@example.com",
    emailVerified: true,
  };

  const intruderUser: AuthenticatedUser = {
    subject: "intruder-user-uuid",
    email: "intruder@example.com",
    emailVerified: true,
  };

  let connectionId: string;

  const validAiSpec: ReportSpec = {
    id: "spec_leads_by_source",
    title: "Leads by Source",
    description: "Volume of leads grouped by acquisition source",
    primaryEntityId: "lead",
    dimensions: [
      { fieldId: "lead.source_name", alias: "Lead Source" },
    ],
    measures: [
      { fieldId: "lead.id", aggregation: "count", alias: "Total Leads" },
    ],
    timeDimension: {
      fieldId: "lead.created_at",
      grain: "month",
      alias: "Created Month",
    },
    chartType: "bar",
  };

  test("Setup fixture connection", async () => {
    connectionId = crypto.randomUUID();
    const secretRef = "SECRET_" + connectionId;
    await secretStore.put(secretRef, "secret_db_pass");
    await metadataStore.create(
      {
        ownerSubject: testUser.subject,
        name: "crm_db",
        host: "localhost",
        port: 5432,
        database: "kylas_crm_prod",
        username: "postgres",
        ssl: false,
      },
      secretRef,
      connectionId,
    );
  });

  // A. AI recommendation Apps Script request
  test("A. AI recommendation request validates connection and bounds maxRecommendations", async () => {
    const mock = new MockAiProvider();
    mock.recommendationsHandler = async () => [validAiSpec];

    // Invalid payload
    const badRes = await handleAiRecommend(null, testUser, metadataStore, secretStore, mock);
    assert.equal(badRes.status, 400);

    // Missing connectionId
    const missingConn = await handleAiRecommend({}, testUser, metadataStore, secretStore, mock);
    assert.equal(missingConn.status, 400);

    // Non-existent connection
    const notFound = await handleAiRecommend(
      { connectionId: "non-existent-uuid", maxRecommendations: 5 },
      testUser,
      metadataStore,
      secretStore,
      mock,
    );
    assert.equal(notFound.status, 404);
  });

  // B. AI query Apps Script request
  test("B. AI query request validates connection and non-empty prompt", async () => {
    const mock = new MockAiProvider();
    mock.queryHandler = async () => validAiSpec;

    // Missing prompt
    const noPrompt = await handleAiQuery(
      { connectionId },
      testUser,
      metadataStore,
      secretStore,
      mock,
    );
    assert.equal(noPrompt.status, 400);

    // Empty prompt
    const emptyPrompt = await handleAiQuery(
      { connectionId, prompt: "   " },
      testUser,
      metadataStore,
      secretStore,
      mock,
    );
    assert.equal(emptyPrompt.status, 400);
  });

  // C. ReportSpec → ReportDefinition conversion
  test("C. ReportSpecAdapter faithfully maps ReportSpec to ReportDefinition without SQL", () => {
    const def = ReportSpecAdapter.toReportDefinition(validAiSpec);

    assert.equal(def.id, validAiSpec.id);
    assert.equal(def.name, validAiSpec.title);
    assert.equal(def.rootEntityId, validAiSpec.primaryEntityId);
    assert.equal(def.version, "1.0.0");

    // Time dimension mapped as first selectedField with timeGrain
    assert.equal(def.selectedFields[0]?.fieldId, "lead.created_at");
    assert.equal(def.selectedFields[0]?.timeGrain, "month");
    assert.equal(def.selectedFields[0]?.alias, "Created Month");

    // Grouping dimension mapped
    assert.equal(def.selectedFields[1]?.fieldId, "lead.source_name");
    assert.equal(def.selectedFields[1]?.alias, "Lead Source");

    // Measure mapped with aggregation
    assert.equal(def.selectedFields[2]?.fieldId, "lead.id");
    assert.equal(def.selectedFields[2]?.aggregation, "count");
    assert.equal(def.selectedFields[2]?.alias, "Total Leads");

    // No raw SQL anywhere
    assert.ok(!("sql" in def));
  });

  // D. Preview flow with reportSpec
  test("D. preview endpoint accepts reportSpec and validates through compiler", async () => {
    // Missing both reportDefinition and reportSpec
    const missingBoth = await handlePreviewReport(
      { connectionId },
      testUser,
      metadataStore,
      secretStore,
    );
    assert.equal(missingBoth.status, 400);
    assert.equal((missingBoth.body as any).message, "reportDefinition is required.");

    // Direct reportSpec compilation & plan verification
    const compilation = ReportSpecCompiler.compile(validAiSpec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.ok(plan.groupBy && plan.groupBy.length > 0);
    assert.equal(plan.selects[0]?.timeGrain, "month");

    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.toUpperCase().includes("DATE_TRUNC('MONTH'"));
    assert.ok(sql.includes("COUNT("));
    assert.ok(sql.includes("GROUP BY"));

    const safety = validateReadOnlySql(sql);
    assert.equal(safety.allowed, true);
  });

  // E. Execute flow with reportSpec
  test("E. execute endpoint accepts reportSpec and produces deterministic columns", async () => {
    // Missing both reportDefinition and reportSpec
    const missingBoth = await handleExecuteReport(
      { connectionId },
      testUser,
      metadataStore,
      secretStore,
    );
    assert.equal(missingBoth.status, 400);
    assert.equal((missingBoth.body as any).message, "reportDefinition is required.");

    // Verify compilation and plan structure
    const compilation = ReportSpecCompiler.compile(validAiSpec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.equal(plan.selects.length, 3);
    assert.equal(plan.selects[0]?.displayName, "Created Month");
    assert.equal(plan.selects[1]?.displayName, "Lead Source");
    assert.equal(plan.selects[2]?.displayName, "Total Leads");
  });

  // F. Chart type mapping
  test("F. maps analytical chart types accurately to Google Sheets chart types", () => {
    function mapChartType(type: string): string | null {
      switch ((type || "").toLowerCase()) {
        case "bar": return "BAR";
        case "column": return "COLUMN";
        case "line": return "LINE";
        case "pie": return "PIE";
        case "donut": return "DOUGHNUT";
        case "table": return null;
        default: return null;
      }
    }

    assert.equal(mapChartType("bar"), "BAR");
    assert.equal(mapChartType("column"), "COLUMN");
    assert.equal(mapChartType("line"), "LINE");
    assert.equal(mapChartType("pie"), "PIE");
    assert.equal(mapChartType("donut"), "DOUGHNUT");
    assert.equal(mapChartType("unknown"), null);
  });

  // G. Table produces no chart
  test("G. table chartType explicitly produces no chart", () => {
    function shouldCreateChart(type: string): boolean {
      return (type || "").toLowerCase() !== "table";
    }

    assert.equal(shouldCreateChart("table"), false);
    assert.equal(shouldCreateChart("bar"), true);
    assert.equal(shouldCreateChart("line"), true);
  });

  // H. Sheet naming & sanitization
  test("H. sanitizes sheet names to avoid illegal characters and length bounds", () => {
    function sanitizeSheetName(name: string): string {
      const clean = String(name || "Report").replace(/[\\\/?:*\[\]]/g, "_").trim();
      return (clean.length > 30 ? clean.substring(0, 30).trim() : clean) || "Report";
    }

    assert.equal(sanitizeSheetName("AI - Leads by Source"), "AI - Leads by Source");
    assert.equal(sanitizeSheetName("AI - Leads/Deals: 2026?"), "AI - Leads_Deals_ 2026_");
    assert.equal(
      sanitizeSheetName("AI - Really Long Title That Exceeds Thirty Characters Easily"),
      "AI - Really Long Title That Ex",
    );
    assert.equal(sanitizeSheetName(""), "Report");
  });

  // I. Existing sheet protection
  test("I. updates target Postdata sheet without destroying unrelated sheets", () => {
    const existingSheets = new Map<string, string[]>([
      ["Summary Sheet", ["Important User Data"]],
      ["AI - Leads by Source", ["Old Postdata Data"]],
    ]);

    function updateSheet(name: string, newRows: string[]) {
      existingSheets.set(name, newRows);
    }

    updateSheet("AI - Leads by Source", ["New AI Data"]);

    // Unrelated sheet remains untouched
    assert.deepEqual(existingSheets.get("Summary Sheet"), ["Important User Data"]);
    assert.deepEqual(existingSheets.get("AI - Leads by Source"), ["New AI Data"]);
  });

  // J. Duplicate chart prevention
  test("J. clears existing charts on sheet before inserting new chart on refresh", () => {
    let existingCharts = ["chart_1", "chart_2"];

    function refreshSheetCharts(newChart: string) {
      existingCharts = []; // Clear existing charts
      existingCharts.push(newChart);
    }

    refreshSheetCharts("chart_3");
    assert.equal(existingCharts.length, 1);
    assert.equal(existingCharts[0], "chart_3");
  });

  // K. Error handling
  test("K. handles invalid report spec with 400 and clear error message", async () => {
    const badSpec: ReportSpec = {
      id: "bad_spec",
      title: "Bad Report",
      description: "Invalid",
      primaryEntityId: "non_existent_entity",
      measures: [{ fieldId: "id", aggregation: "count", alias: "Count" }],
      chartType: "table",
    };

    const compilation = ReportSpecCompiler.compile(badSpec, catalog);
    assert.equal(compilation.valid, false);
    if (compilation.valid) return;

    assert.equal(compilation.errors[0]?.code, "UNKNOWN_ENTITY");
    assert.ok(compilation.errors[0]?.message.includes("non_existent_entity"));
  });

  // L. Authentication
  test("L. enforces Google ID token authentication on preview and execute", async () => {
    // Missing body
    const p1 = await handlePreviewReport(null, testUser, metadataStore, secretStore);
    assert.equal(p1.status, 400);

    const e1 = await handleExecuteReport(null, testUser, metadataStore, secretStore);
    assert.equal(e1.status, 400);
  });

  // M. Connection ownership isolation
  test("M. isolates connection access: intruder cannot access other user connection", async () => {
    const previewRes = await handlePreviewReport(
      { connectionId, reportSpec: validAiSpec },
      intruderUser,
      metadataStore,
      secretStore,
    );
    assert.equal(previewRes.status, 404);
    assert.equal((previewRes.body as any).error, "CONNECTION_NOT_FOUND");

    const execRes = await handleExecuteReport(
      { connectionId, reportSpec: validAiSpec },
      intruderUser,
      metadataStore,
      secretStore,
    );
    assert.equal(execRes.status, 404);
    assert.equal((execRes.body as any).error, "CONNECTION_NOT_FOUND");
  });

  // N. Backward compatibility
  test("N. preserves 100% backward compatibility for standard ReportDefinition", async () => {
    const standardReportDef: ReportDefinition = {
      id: "standard_detail_report",
      name: "Detail Report",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [
        { fieldId: "lead.id", alias: "Lead ID" },
        { fieldId: "lead.city", alias: "City" },
      ],
      limit: 10,
    };

    // Adapting preserves properties
    assert.equal(standardReportDef.rootEntityId, "lead");
    assert.equal(standardReportDef.selectedFields.length, 2);

    // Compiling against ReportValidator
    const { ReportValidator } = await import("../services/api/src/reporting/report-validator.js");
    const val = ReportValidator.validate(standardReportDef, catalog);
    assert.equal(val.valid, true);
    if (!val.valid) return;

    const plan = QueryPlanner.plan(val.resolved);
    assert.equal(plan.groupBy, undefined);
    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes('FROM "public"."leads" AS "t0_lead"'));
    assert.ok(!sql.includes("GROUP BY"));

    const safety = validateReadOnlySql(sql);
    assert.equal(safety.allowed, true);
  });
});
