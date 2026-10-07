import test, { describe } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { handlePreviewReport, handleExecuteReport } from "../services/api/src/routes.js";
import { InMemoryConnectionMetadataStore } from "../services/api/src/connection-store.js";
import type { SecretStore } from "../services/api/src/secret-store.js";
import type { AuthenticatedUser } from "../services/api/src/auth.js";
import { ReportSpecCompiler } from "../services/api/src/ai/reportspec-compiler.js";
import { QueryPlanner } from "../services/api/src/reporting/query-planner.js";
import { SqlRenderer } from "../services/api/src/reporting/sql-renderer.js";
import { KylasSemanticCatalogBuilder } from "../services/api/src/semantic/kylas-catalog-builder.js";
import { sampleSchemaCatalog } from "./fixtures/sample-schema.js";
import {
  buildReportSpecFromState,
  validateBuilderState,
  createDefaultBuilderState,
  populateBuilderStateFromSpec,
  resolveDateRangePreset,
  type ReportBuilderState,
  type DateRangePreset,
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

describe("Phase F.5: Postdata Report Builder Product Hardening", () => {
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

  // 1. Multi-Entity / Relationship Field Selection
  test("1. multi-entity report: combines Lead, User, and Deal fields across valid relationships", () => {
    const multiEntitySpec: ReportSpec = {
      id: "spec_multi_entity",
      title: "Lead Conversions with Assigned User & Deal Value",
      description: "Multi-entity report across Lead -> User and Lead -> Deal via Conversion",
      primaryEntityId: "lead",
      chartType: "table",
      dimensions: [
        { fieldId: "lead.source_name", alias: "Lead Source" },
        { fieldId: "user.first_name", alias: "Owner First Name", relationshipPathId: "lead->user" },
        { fieldId: "user.last_name", alias: "Owner Last Name", relationshipPathId: "lead->user" },
      ],
      measures: [
        { fieldId: "deal.estimated_value", aggregation: "sum", alias: "Total Deal Value", relationshipPathId: "lead->deal_via_conversion" },
      ],
      limit: 50,
    };

    const compilation = ReportSpecCompiler.compile(multiEntitySpec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.equal(plan.rootTable.entityId, "lead");
    assert.ok(plan.joins.length >= 2, "Must join user and conversion deal");
    assert.ok(plan.joins.some((j) => j.relationshipPathId === "lead->user"));
    assert.ok(plan.joins.some((j) => j.relationshipPathId === "lead->deal_via_conversion"));

    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes("LEFT JOIN"), "Must render left joins");
    assert.ok(sql.includes("GROUP BY"), "Must group by dimensions when measure aggregated");
  });

  // 2. Reject Invalid Relationship Traversal
  test("2. reject invalid relationship path not present in SemanticCatalog", () => {
    const invalidRelSpec: ReportSpec = {
      id: "spec_invalid_rel",
      title: "Invalid Relationship Report",
      description: "Trying to use an unauthorized or non-existent join path",
      primaryEntityId: "lead",
      chartType: "column",
      dimensions: [
        { fieldId: "deal.name", alias: "Deal Name", relationshipPathId: "lead->invalid_product_hack" },
      ],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Lead Count" }],
      limit: 10,
    };

    const compilation = ReportSpecCompiler.compile(invalidRelSpec, catalog);
    assert.equal(compilation.valid, false);
    assert.ok(compilation.errors.length > 0, "Must return validation errors");
  });

  // 3. Date Presets Generation
  test("3. resolveDateRangePreset generates correct UTC ISO boundaries", () => {
    const ref = new Date("2026-10-04T12:00:00Z");

    const today = resolveDateRangePreset("today", ref);
    assert.equal(today.fromIso, "2026-10-04T00:00:00.000Z");
    assert.equal(today.toIso, "2026-10-04T23:59:59.999Z");

    const last30 = resolveDateRangePreset("last_30_days", ref);
    assert.ok(last30.fromIso.startsWith("2026-09-04"));
    assert.equal(last30.toIso, "2026-10-04T12:00:00.000Z");

    const thisMonth = resolveDateRangePreset("this_month", ref);
    assert.equal(thisMonth.fromIso, "2026-10-01T00:00:00.000Z");
  });

  // 4. Custom Date Range & Filters Compilation
  test("4. date range filter compiles into parameterized WHERE conditions", () => {
    const dateRangeSpec: ReportSpec = {
      id: "spec_date_filter",
      title: "Leads Last 30 Days",
      description: "Leads filtered by created_at range",
      primaryEntityId: "lead",
      chartType: "column",
      dimensions: [{ fieldId: "lead.source_name", alias: "Source" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
      filters: [
        {
          fieldId: "lead.created_at",
          operator: "between",
          values: ["2026-09-01T00:00:00Z", "2026-09-30T23:59:59Z"],
        },
      ],
      limit: 20,
    };

    const compilation = ReportSpecCompiler.compile(dateRangeSpec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.equal(plan.where.length, 1);
    assert.equal(plan.where[0]?.operator, "between");
    assert.equal(plan.parameters.length, 2);

    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes("BETWEEN $1 AND $2"));
  });

  // 5. String & Numeric Typed Filters
  test("5. typed filters: string contains and numeric greater_than compile safely", () => {
    const filterSpec: ReportSpec = {
      id: "spec_typed_filters",
      title: "Qualified High Value Deals",
      description: "Filtered by name and amount",
      primaryEntityId: "deal",
      chartType: "bar",
      dimensions: [{ fieldId: "deal.name", alias: "Deal Name" }],
      measures: [{ fieldId: "deal.estimated_value", aggregation: "sum", alias: "Total Pipeline" }],
      filters: [
        {
          fieldId: "deal.name",
          operator: "contains",
          values: ["Proposal"],
        },
        {
          fieldId: "deal.estimated_value",
          operator: "greater_than_or_equal",
          values: [50000],
        },
      ],
    };

    const compilation = ReportSpecCompiler.compile(filterSpec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.equal(plan.where.length, 2);
    assert.equal(plan.parameters[0], "Proposal");
    assert.equal(plan.parameters[1], 50000);

    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes("ILIKE ('%' || $1 || '%')"));
    assert.ok(sql.includes(">= $2"));
  });

  // 6. Sorting & Top-N Ranking
  test("6. sorting and limit generate deterministic ORDER BY and LIMIT clause", () => {
    const top10Spec: ReportSpec = {
      id: "spec_top10",
      title: "Top 10 Lead Sources by Conversion",
      description: "Top 10 ranking",
      primaryEntityId: "lead",
      chartType: "bar",
      dimensions: [{ fieldId: "lead.source_name", alias: "Source" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
      sorting: [
        {
          alias: "Total Leads",
          direction: "desc",
        },
      ],
      limit: 10,
    };

    const compilation = ReportSpecCompiler.compile(top10Spec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.equal(plan.limit, 10);
    assert.equal(plan.orderBy.length, 1);
    assert.equal(plan.orderBy[0]?.direction, "DESC");

    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes('ORDER BY "Total Leads" DESC'));
    assert.ok(sql.includes("LIMIT 11")); // overfetch by 1 for truncation detection
  });

  // 7. AI ReportSpec → ReportBuilderState Bidirectional Flow
  test("7. AI ReportSpec seamlessly populates ReportBuilderState for user customization", () => {
    const aiSpec: ReportSpec = {
      id: "ai_generated_123",
      title: "AI Recommendation: Leads by Source",
      description: "Generated by Gemini",
      primaryEntityId: "lead",
      chartType: "donut",
      dimensions: [{ fieldId: "lead.source_name", alias: "Lead Source" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
      timeDimension: { fieldId: "lead.created_at", grain: "month", alias: "Created Month" },
      filters: [{ fieldId: "lead.source_name", operator: "is_not_null", values: [] }],
      sorting: [{ fieldId: "lead.id", direction: "desc" }],
      limit: 8,
    };

    const builderState = populateBuilderStateFromSpec(aiSpec);
    assert.equal(builderState.primaryEntityId, "lead");
    assert.equal(builderState.chartType, "donut");
    assert.equal(builderState.dimensions.length, 1);
    assert.equal(builderState.measures.length, 1);
    assert.equal(builderState.timeDimension?.grain, "month");
    assert.equal(builderState.filters.length, 1);
    assert.equal(builderState.limit, 8);

    // User modifies builder state (e.g. changes chart to bar and limit to 15)
    builderState.chartType = "bar";
    builderState.limit = 15;

    const userSpec = buildReportSpecFromState(builderState);
    assert.equal(userSpec.chartType, "bar");
    assert.equal(userSpec.limit, 15);
    assert.equal(userSpec.dimensions?.length, 1);
  });

  // 8. Security & SQLGuard Validation
  test("8. SQLGuard blocks any attempt to inject SQL into field names or aliases", () => {
    const injectionSpec: ReportSpec = {
      id: "spec_inject",
      title: "Malicious Report",
      description: "SQL Injection attempt",
      primaryEntityId: "lead",
      chartType: "column",
      dimensions: [{ fieldId: "lead.source_name'; DROP TABLE users; --", alias: "Bad Source" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
    };

    const compilation = ReportSpecCompiler.compile(injectionSpec, catalog);
    assert.equal(compilation.valid, false, "Must reject non-existent field from catalog");
  });
});
