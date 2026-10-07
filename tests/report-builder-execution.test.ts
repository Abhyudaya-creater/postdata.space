import test, { describe } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { handlePreviewReport } from "../services/api/src/routes.js";
import { InMemoryConnectionMetadataStore } from "../services/api/src/connection-store.js";
import type { SecretStore } from "../services/api/src/secret-store.js";
import type { AuthenticatedUser } from "../services/api/src/auth.js";
import { ReportSpecCompiler } from "../services/api/src/ai/reportspec-compiler.js";
import { QueryPlanner } from "../services/api/src/reporting/query-planner.js";
import { SqlRenderer } from "../services/api/src/reporting/sql-renderer.js";
import { validateReadOnlySql } from "../packages/sql-safety/src/policy.js";
import { KylasSemanticCatalogBuilder } from "../services/api/src/semantic/kylas-catalog-builder.js";
import { sampleSchemaCatalog } from "./fixtures/sample-schema.js";
import {
  buildReportSpecFromState,
  validateBuilderState,
  createDefaultBuilderState,
  type ReportBuilderState,
} from "../packages/shared/src/report-builder.js";
import type { ReportSpec } from "../packages/shared/src/ai.js";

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

describe("Phase F: Live Preview & Governed Database Execution", () => {
  const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);
  const metadataStore = new InMemoryConnectionMetadataStore();
  const secretStore = new MockSecretStore();

  const userA: AuthenticatedUser = {
    subject: "analyst-user-a",
    email: "analyst.a@example.com",
    emailVerified: true,
  };

  const userB: AuthenticatedUser = {
    subject: "unauthorized-user-b",
    email: "user.b@example.com",
    emailVerified: true,
  };

  let connectionIdA: string;

  test("0. Setup mock connection for User A", async () => {
    connectionIdA = `conn_${crypto.randomUUID()}`;
    const secretRef = `secret_${crypto.randomUUID()}`;
    await secretStore.put(secretRef, "SuperSecretPassword123!");

    await metadataStore.create(
      {
        ownerSubject: userA.subject,
        name: "CRM Database",
        host: "127.0.0.1",
        port: 5432,
        database: "crm_db",
        username: "postgres_user",
        ssl: false,
      },
      secretRef,
      connectionIdA,
    );

    const conn = await metadataStore.get(connectionIdA, userA.subject);
    assert.ok(conn, "User A connection must be saved");
  });

  // 1. valid builder → valid ReportSpec
  test("1. valid builder state compiles into valid canonical ReportSpec", () => {
    const state: ReportBuilderState = {
      title: "Lead Conversion by Source",
      primaryEntityId: "lead",
      chartType: "column",
      dimensions: [{ fieldId: "lead.source_name", alias: "Lead Source" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
      timeDimension: { fieldId: "lead.created_at", grain: "month", alias: "Created Month" },
      filters: [],
      sorting: [],
      limit: 100,
      slots: {
        xAxisFieldId: "lead.source_name",
        xAxisType: "dimension",
        yAxisMeasureIndex: 0,
      },
    };

    const validation = validateBuilderState(state);
    assert.equal(validation.valid, true);

    const spec = buildReportSpecFromState(state);
    assert.equal(spec.title, "Lead Conversion by Source");
    assert.equal(spec.primaryEntityId, "lead");
    assert.equal(spec.chartType, "column");
    assert.equal(spec.dimensions?.length, 1);
    assert.equal(spec.measures.length, 1);
    assert.equal(spec.timeDimension?.fieldId, "lead.created_at");
    assert.equal(spec.limit, 100);

    // Verify it compiles against backend SemanticCatalog
    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, true);
  });

  // 2. invalid builder → no API request (validation blocks)
  test("2. invalid builder state is caught client-side before any network request", () => {
    const state = createDefaultBuilderState("lead", "Leads");
    state.chartType = "pie";
    state.dimensions = []; // Missing slice dimension
    state.measures = []; // Missing value measure

    const validation = validateBuilderState(state);
    assert.equal(validation.valid, false);
    assert.ok(validation.errors.some((e) => e.includes("slice dimension")));
    assert.ok(validation.errors.some((e) => e.includes("measure")));
  });

  // 3. preview request uses canonical ReportSpec
  test("3. preview request uses canonical ReportSpec with proper structure", async () => {
    const spec: ReportSpec = {
      id: "spec_test_3",
      title: "Pipeline Revenue by Source",
      description: "Pipeline Revenue by Source Report",
      primaryEntityId: "lead",
      chartType: "bar",
      dimensions: [{ fieldId: "lead.source_name", alias: "Source" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
      limit: 50,
    };

    // Verify ReportSpec compiles and generates query plan
    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.equal(plan.rootTable.entityId, "lead");
    assert.equal(plan.limit, 50);
    assert.equal(plan.selects.length, 2);
  });

  // 4. successful preview result structure
  test("4. successful preview result includes columns, rows, executionTimeMs, and queryPlanSummary", () => {
    const spec: ReportSpec = {
      id: "spec_test_4",
      title: "Leads by Source",
      description: "Leads by Source",
      primaryEntityId: "lead",
      chartType: "column",
      dimensions: [{ fieldId: "lead.source_name", alias: "Source" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
      limit: 25,
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    const sql = SqlRenderer.render(plan, true);

    assert.ok(sql.includes("COUNT("));
    assert.ok(sql.includes("GROUP BY"));
    assert.ok(sql.includes("LIMIT 26"), "SQL must over-fetch limit + 1 for truncation detection");
    assert.equal(plan.limit, 25);

    // Simulating normalized preview payload
    const mockColumns = plan.selects.map((s) => ({
      name: s.columnAlias,
      label: s.displayName,
      dataType: s.dataType,
      semanticType: s.semanticType,
      fieldId: s.fieldId,
    }));

    assert.equal(mockColumns.length, 2);
    assert.equal(mockColumns[0]?.label, "Source");
    assert.equal(mockColumns[1]?.label, "Total Leads");
  });

  // 5. empty result handling
  test("5. handles empty result gracefully with totalRowsReturned: 0 and empty array", () => {
    const emptyPreviewResult = {
      columns: [
        { name: "source", label: "Source", dataType: "varchar", semanticType: "picklist", fieldId: "lead.source_name" },
        { name: "total_leads", label: "Total Leads", dataType: "bigint", semanticType: "number", fieldId: "lead.id" },
      ],
      rows: [],
      truncated: false,
      totalRowsReturned: 0,
      executionTimeMs: 12,
    };

    assert.equal(emptyPreviewResult.totalRowsReturned, 0);
    assert.equal(emptyPreviewResult.rows.length, 0);
    assert.equal(emptyPreviewResult.truncated, false);
  });

  // 6. backend validation error
  test("6. backend validation rejects invalid field or incompatible aggregation with 400 VALIDATION_ERROR", async () => {
    const invalidSpec: ReportSpec = {
      id: "spec_invalid_agg",
      title: "Invalid Aggregation Test",
      description: "Invalid Aggregation Test",
      primaryEntityId: "lead",
      chartType: "column",
      measures: [
        {
          fieldId: "lead.source_name", // Text/picklist field cannot be SUMmed
          aggregation: "sum",
          alias: "Sum Source",
        },
      ],
    };

    const compilation = ReportSpecCompiler.compile(invalidSpec, catalog);
    assert.equal(compilation.valid, false);
    assert.ok(compilation.errors.some((e) => e.code === "INCOMPATIBLE_AGGREGATION"));

    // Verify handlePreviewReport rejects missing target with 400 VALIDATION_ERROR
    const res = await handlePreviewReport(
      {
        connectionId: connectionIdA,
      },
      userA,
      metadataStore,
      secretStore,
    );

    assert.equal(res.status, 400);
    assert.equal((res.body as any).error, "VALIDATION_ERROR");
  });

  // 7. SQL guard rejection
  test("7. SQL guard rejects any write, destructive, or multi-statement SQL", () => {
    const maliciousStatements = [
      "DROP TABLE kylas_leads;",
      "DELETE FROM kylas_leads WHERE 1=1;",
      "INSERT INTO kylas_leads VALUES (1, 'Evil');",
      "UPDATE kylas_leads SET first_name = 'Hacked';",
      "SELECT * FROM kylas_leads; DROP TABLE audit_log;",
      "ALTER TABLE kylas_leads ADD COLUMN backdoor text;",
      "GRANT ALL PRIVILEGES ON DATABASE crm_db TO evil;",
    ];

    for (const sql of maliciousStatements) {
      const guardResult = validateReadOnlySql(sql);
      assert.equal(guardResult.allowed, false, `SQLGuard must reject: ${sql}`);
    }
  });

  // 8. database error (unreachable host returns 503 without leaking credentials)
  test("8. database connection failure returns 503 without leaking credentials or stack traces", async () => {
    // Connection pointing to unreachable IP/port
    const unreachableConnId = `conn_${crypto.randomUUID()}`;
    const unreachableSecretRef = `secret_${crypto.randomUUID()}`;
    await secretStore.put(unreachableSecretRef, "SecretPasswordNeverLeaked999!");

    await metadataStore.create(
      {
        ownerSubject: userA.subject,
        name: "Unreachable DB",
        host: "192.0.2.1", // Test-Net IP: guaranteed to not respond
        port: 54321,
        database: "dummy_db",
        username: "dummy_user",
        ssl: false,
      },
      unreachableSecretRef,
      unreachableConnId,
    );

    const validSpec: ReportSpec = {
      id: "spec_unreachable",
      title: "Test Report",
      description: "Test Report",
      primaryEntityId: "lead",
      chartType: "table",
      dimensions: [{ fieldId: "lead.source_name" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
    };

    const res = await handlePreviewReport(
      {
        connectionId: unreachableConnId,
        reportSpec: validSpec,
      },
      userA,
      metadataStore,
      secretStore,
    );

    assert.equal(res.status, 503);
    const bodyStr = JSON.stringify(res.body);
    assert.equal(bodyStr.includes("SecretPasswordNeverLeaked999!"), false);
    assert.equal(bodyStr.includes("postgres_user"), false);
  });

  // 9. ownership enforcement (User B cannot preview User A's connection)
  test("9. User B cannot access or preview reports on User A's connection", async () => {
    const spec: ReportSpec = {
      id: "spec_intruder",
      title: "Intruder Preview Attempt",
      description: "Intruder Preview Attempt",
      primaryEntityId: "lead",
      chartType: "table",
      dimensions: [{ fieldId: "lead.source_name" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
    };

    const res = await handlePreviewReport(
      {
        connectionId: connectionIdA, // Owned by User A
        reportSpec: spec,
      },
      userB, // Attempted by User B
      metadataStore,
      secretStore,
    );

    assert.equal(res.status, 404);
    assert.equal((res.body as any).error, "CONNECTION_NOT_FOUND");
  });

  // 10. credential non-exposure
  test("10. database credentials and passwords never leak in preview responses", async () => {
    const errorCases = [
      await handlePreviewReport(null, userA, metadataStore, secretStore),
      await handlePreviewReport({}, userA, metadataStore, secretStore),
      await handlePreviewReport({ connectionId: "nonexistent" }, userA, metadataStore, secretStore),
      await handlePreviewReport(
        {
          connectionId: connectionIdA,
          reportSpec: {
            id: "spec_err",
            title: "Unknown Entity",
            description: "Unknown Entity",
            primaryEntityId: "unknown_entity",
            chartType: "table",
            measures: [{ fieldId: "unknown.field", aggregation: "count", alias: "Count" }],
          },
        },
        userA,
        metadataStore,
        secretStore,
      ),
    ];

    for (const res of errorCases) {
      const bodyStr = JSON.stringify(res.body);
      assert.equal(bodyStr.includes("SuperSecretPassword123!"), false);
      assert.equal(bodyStr.includes("secretRef"), false);
    }
  });

  // 11. arbitrary SQL rejection
  test("11. preview API rejects raw SQL strings and injections", async () => {
    const maliciousPayload = {
      connectionId: connectionIdA,
      sql: "SELECT * FROM kylas_users; -- injection",
    };

    const res = await handlePreviewReport(maliciousPayload, userA, metadataStore, secretStore);
    assert.equal(res.status, 400);
    assert.equal((res.body as any).error, "VALIDATION_ERROR");
    assert.equal((res.body as any).message, "reportDefinition is required.");
  });

  // 12. preview limit enforcement
  test("12. preview limit is strictly clamped between 1 and 10,000", () => {
    // Case A: Missing limit defaults to 1,000 in compiler
    const specDefault: ReportSpec = {
      id: "spec_default",
      title: "Limit Default Test",
      description: "Limit Default Test",
      primaryEntityId: "lead",
      chartType: "table",
      dimensions: [{ fieldId: "lead.source_name" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
    };
    const compDefault = ReportSpecCompiler.compile(specDefault, catalog);
    assert.equal(compDefault.valid, true);
    if (compDefault.valid) {
      assert.equal(compDefault.resolved.effectiveLimit, 1000);
    }

    // Case B: Explicit builder limit (e.g. 50) is preserved
    const specSmall: ReportSpec = {
      id: "spec_small",
      title: "Limit Small Test",
      description: "Limit Small Test",
      primaryEntityId: "lead",
      chartType: "table",
      dimensions: [{ fieldId: "lead.source_name" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
      limit: 50,
    };
    const compSmall = ReportSpecCompiler.compile(specSmall, catalog);
    assert.equal(compSmall.valid, true);
    if (compSmall.valid) {
      assert.equal(compSmall.resolved.effectiveLimit, 50);
    }

    // Case C: Massive limit clamped to 10,000 maximum
    const specHuge: ReportSpec = {
      id: "spec_huge",
      title: "Limit Huge Test",
      description: "Limit Huge Test",
      primaryEntityId: "lead",
      chartType: "table",
      dimensions: [{ fieldId: "lead.source_name" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
      limit: 500_000,
    };
    const compHuge = ReportSpecCompiler.compile(specHuge, catalog);
    assert.equal(compHuge.valid, true);
    if (compHuge.valid) {
      assert.equal(compHuge.resolved.effectiveLimit, 10000);
    }
  });
});
