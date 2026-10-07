import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { ReportSpec, TimeGrain } from "../packages/shared/src/ai.js";
import { KylasSemanticCatalogBuilder } from "../services/api/src/semantic/kylas-catalog-builder.js";
import { ReportSpecCompiler } from "../services/api/src/ai/reportspec-compiler.js";
import { QueryPlanner } from "../services/api/src/reporting/query-planner.js";
import { SqlRenderer } from "../services/api/src/reporting/sql-renderer.js";
import { sampleSchemaCatalog } from "./fixtures/sample-schema.js";

describe("Time Dimension, Sorting, and Cross-Entity Visual Regression Tests", () => {
  const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);

  // 1. Exact Screenshot Configuration: Number of Leads by Month (BAR chart, Month ASC, Limit 100)
  test("1. Number of Leads by Month: Created At + Month Grain + Count + Sort ASC renders valid PostgreSQL SQL", () => {
    const spec: ReportSpec = {
      id: "spec_leads_by_month",
      title: "Number of Leads by Month",
      description: "Leads grouped by month",
      primaryEntityId: "lead",
      chartType: "bar",
      timeDimension: {
        fieldId: "lead.created_at",
        grain: "month",
        alias: "Created Month",
      },
      measures: [
        {
          fieldId: "lead.id",
          aggregation: "count",
          alias: "Count of Leads",
        },
      ],
      sorting: [
        {
          fieldId: "lead.created_at",
          direction: "asc",
        },
      ],
      limit: 100,
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, true, "Compilation should succeed");
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.equal(plan.selects.length, 2);
    assert.equal(plan.groupBy?.length, 1);
    assert.equal(plan.groupBy?.[0]?.timeGrain, "month");

    // Critical assertion: ORDER BY must order by the columnAlias (e.g. "Created Month"), NOT the raw unaggregated column
    assert.equal(plan.orderBy.length, 1);
    assert.equal(plan.orderBy[0]?.columnAlias, "Created Month");
    assert.equal(plan.orderBy[0]?.direction, "ASC");

    const sql = SqlRenderer.render(plan, true);
    // Verify SQL syntax
    assert.ok(sql.includes(`DATE_TRUNC('month',`));
    assert.ok(sql.includes(`created_at") AS "Created Month"`));
    assert.ok(sql.includes(`COUNT(`));
    assert.ok(sql.includes(`) AS "Count of Leads"`));
    assert.ok(sql.includes(`GROUP BY DATE_TRUNC('month',`));
    assert.ok(sql.includes(`ORDER BY "Created Month" ASC`));
    // Ensure raw un-grouped column is NOT in ORDER BY
    assert.ok(!sql.includes(`ORDER BY "t0_lead"."created_at" ASC`) && !sql.includes(`ORDER BY "t0"."created_at" ASC`));
  });

  // 2. All Time Grains: day, week, month, quarter, year
  const grains: TimeGrain[] = ["day", "week", "month", "quarter", "year"];
  for (const grain of grains) {
    test(`2.${grain}. Time Dimension with grain '${grain}' compiles and orders by alias correctly`, () => {
      const spec: ReportSpec = {
        id: `spec_leads_by_${grain}`,
        title: `Leads by ${grain}`,
        description: `Leads grouped by ${grain}`,
        primaryEntityId: "lead",
        chartType: "column",
        timeDimension: {
          fieldId: "lead.created_at",
          grain,
          alias: `Created_${grain}`,
        },
        measures: [
          {
            fieldId: "lead.id",
            aggregation: "count",
            alias: "Total_Leads",
          },
        ],
        sorting: [
          {
            fieldId: "lead.created_at",
            direction: "desc",
          },
        ],
        limit: 50,
      };

      const compilation = ReportSpecCompiler.compile(spec, catalog);
      assert.equal(compilation.valid, true);
      if (!compilation.valid) return;

      const plan = QueryPlanner.plan(compilation.resolved);
      assert.equal(plan.orderBy[0]?.columnAlias, `Created_${grain}`);
      assert.equal(plan.orderBy[0]?.direction, "DESC");

      const sql = SqlRenderer.render(plan, true);
      assert.ok(sql.includes(`DATE_TRUNC('${grain}',`));
      assert.ok(sql.includes(`ORDER BY "Created_${grain}" DESC`));
    });
  }

  // 3. Top-N Measure Sorting
  test("3. Top-N measure sorting: orders by measure alias without PostgreSQL aggregation errors", () => {
    const spec: ReportSpec = {
      id: "spec_top_deals_by_pipeline",
      title: "Deals by User Pipeline",
      description: "Pipeline values grouped by deal name",
      primaryEntityId: "deal",
      chartType: "bar",
      dimensions: [
        {
          fieldId: "deal.name",
          alias: "Deal Name",
        },
      ],
      measures: [
        {
          fieldId: "deal.estimated_value",
          aggregation: "sum",
          alias: "Total Pipeline",
        },
      ],
      sorting: [
        {
          fieldId: "deal.estimated_value",
          direction: "desc",
        },
      ],
      limit: 10,
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.equal(plan.orderBy.length, 1);
    assert.equal(plan.orderBy[0]?.columnAlias, "Total Pipeline");
    assert.equal(plan.orderBy[0]?.direction, "DESC");

    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes(`SUM(`) && sql.includes(`AS "Total Pipeline"`));
    assert.ok(sql.includes(`ORDER BY "Total Pipeline" DESC`));
    assert.ok(!sql.includes(`ORDER BY "t0_deal"."estimated_value" DESC`));
  });

  // 4. Cross-Entity Test 1: Lead Source + User Name + Lead Count
  test("4. Cross-entity: Lead Source + User Name (lead->user) + Lead Count", () => {
    const spec: ReportSpec = {
      id: "spec_lead_user",
      title: "Leads by Owner",
      description: "Leads grouped by owner and source",
      primaryEntityId: "lead",
      chartType: "column",
      dimensions: [
        { fieldId: "lead.source_name", alias: "Lead Source" },
        { fieldId: "user.first_name", relationshipPathId: "lead->user", alias: "Owner First Name" },
      ],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
      limit: 100,
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.equal(plan.joins.length, 1);
    assert.equal(plan.joins[0]?.table, "users");

    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes(`LEFT JOIN "public"."users"`));
    assert.ok(sql.includes(`"owner_id" =`));
  });

  // 5. Cross-Entity Test 2: Lead Source + Deal Stage via conversion (lead->deal_via_conversion)
  test("5. Cross-entity: Lead Source + Deal Estimated Value (lead->deal_via_conversion)", () => {
    const spec: ReportSpec = {
      id: "spec_lead_deal_conversion",
      title: "Converted Deal Pipeline by Lead Source",
      description: "Converted deal pipeline grouped by source",
      primaryEntityId: "lead",
      chartType: "bar",
      dimensions: [{ fieldId: "lead.source_name", alias: "Lead Source" }],
      measures: [
        {
          fieldId: "deal.estimated_value",
          relationshipPathId: "lead->deal_via_conversion",
          aggregation: "sum",
          alias: "Converted Value",
        },
      ],
      limit: 100,
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.ok(plan.joins.length >= 2, "Conversion requires multi-hop joins through deal_conversions");

    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes(`leads_deals_conversions`));
    assert.ok(sql.includes(`deals`));
  });

  // 6. Cross-Entity Test 3: Invalid Relationship Path Rejection
  test("6. Cross-entity: Invalid relationship path is safely rejected with clear error", () => {
    const spec: ReportSpec = {
      id: "spec_invalid_rel",
      title: "Invalid Traversal",
      description: "Invalid relationship test",
      primaryEntityId: "lead",
      chartType: "table",
      dimensions: [
        {
          fieldId: "company.name",
          relationshipPathId: "invalid_nonexistent_rel",
          alias: "Company Name",
        },
      ],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, false);
    if (compilation.valid) return;

    assert.equal(compilation.errors[0]?.code, "UNKNOWN_RELATIONSHIP");
  });
});
