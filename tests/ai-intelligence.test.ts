import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { sampleSchemaCatalog } from "./fixtures/sample-schema.js";
import { KylasSemanticCatalogBuilder } from "../services/api/src/semantic/kylas-catalog-builder.js";
import { buildSemanticProfile } from "../services/api/src/ai/semantic-profiler.js";
import { ReportSpecCompiler } from "../services/api/src/ai/reportspec-compiler.js";
import { QueryPlanner } from "../services/api/src/reporting/query-planner.js";
import { SqlRenderer } from "../services/api/src/reporting/sql-renderer.js";
import { validateReadOnlySql } from "../packages/sql-safety/src/policy.js";
import type { ReportSpec } from "../packages/shared/src/ai.js";
import type { ReportDefinition } from "../packages/shared/src/reporting.js";
import { ReportValidator } from "../services/api/src/reporting/report-validator.js";

describe("Phase 3A: AI Intelligence Engine & Aggregation Foundation", () => {
  const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);

  // A. SemanticProfile generation
  test("A. generates a deterministic SemanticProfile from catalog", () => {
    const profile = buildSemanticProfile(catalog);
    assert.ok(profile, "Profile should be generated");
    assert.equal(profile.database, "kylas_crm_prod");
    assert.ok(Array.isArray(profile.entities));
    assert.ok(profile.entities.length > 0);

    const leadEntity = profile.entities.find((e) => e.entityId === "lead");
    assert.ok(leadEntity, "Lead entity must exist in profile");
    assert.equal(leadEntity.label, "Lead");
    assert.equal(leadEntity.category, "core");
  });

  // B. PII and credential exclusion
  test("B. excludes PII candidates and sensitive credentials from profile", () => {
    const profile = buildSemanticProfile(catalog);
    const leadEntity = profile.entities.find((e) => e.entityId === "lead");
    assert.ok(leadEntity);

    // lead.first_name, lead.last_name, lead.emails, lead.phone_numbers are pii_candidate
    const allFieldIds = [
      ...leadEntity.dimensions.map((d) => d.id),
      ...leadEntity.measures.map((m) => m.id),
      ...leadEntity.timeFields.map((t) => t.id),
    ];

    assert.ok(!allFieldIds.includes("lead.first_name"), "first_name must be excluded (PII)");
    assert.ok(!allFieldIds.includes("lead.last_name"), "last_name must be excluded (PII)");
    assert.ok(!allFieldIds.includes("lead.emails"), "emails must be excluded (PII)");
    assert.ok(!allFieldIds.includes("lead.phone_numbers"), "phone_numbers must be excluded (PII)");
    assert.ok(!allFieldIds.some((id) => id.includes("password")), "passwords must never appear");
  });

  // C. Dimensions
  test("C. extracts valid grouping dimensions (text, picklist, boolean)", () => {
    const profile = buildSemanticProfile(catalog);
    const leadEntity = profile.entities.find((e) => e.entityId === "lead");
    assert.ok(leadEntity);

    const dimIds = leadEntity.dimensions.map((d) => d.id);
    assert.ok(dimIds.includes("lead.city"), "city must be a dimension");
    assert.ok(dimIds.includes("lead.state"), "state must be a dimension");
    assert.ok(dimIds.includes("lead.source_name"), "source_name must be a dimension");
    assert.ok(dimIds.includes("lead.campaign_name"), "campaign_name must be a dimension");
  });

  // D. Measures
  test("D. extracts numeric and currency measures", () => {
    const profile = buildSemanticProfile(catalog);
    const dealEntity = profile.entities.find((e) => e.entityId === "deal");
    assert.ok(dealEntity);

    const measureIds = dealEntity.measures.map((m) => m.id);
    assert.ok(
      measureIds.includes("deal.estimated_value"),
      "deal.estimated_value must be recognized as a measure",
    );
  });

  // E. Time fields
  test("E. extracts datetime and date time fields", () => {
    const profile = buildSemanticProfile(catalog);
    const leadEntity = profile.entities.find((e) => e.entityId === "lead");
    assert.ok(leadEntity);

    const timeFieldIds = leadEntity.timeFields.map((t) => t.id);
    assert.ok(timeFieldIds.includes("lead.created_at"), "created_at must be recognized as time field");
  });

  // F. Relationships
  test("F. extracts valid relationship paths between entities", () => {
    const profile = buildSemanticProfile(catalog);
    const leadEntity = profile.entities.find((e) => e.entityId === "lead");
    assert.ok(leadEntity);

    const relPathIds = leadEntity.relationships.map((r) => r.pathId);
    assert.ok(relPathIds.includes("lead->user"), "lead->user relationship must be present");
    assert.ok(relPathIds.includes("lead->pipeline"), "lead->pipeline relationship must be present");
    assert.ok(
      relPathIds.includes("lead->pipeline_stage"),
      "lead->pipeline_stage relationship must be present",
    );
  });

  // G. Valid ReportSpec compilation
  test("G. successfully compiles a valid analytical ReportSpec", () => {
    const spec: ReportSpec = {
      id: "spec_leads_by_source",
      title: "Leads by Source",
      description: "Count of leads grouped by marketing source",
      primaryEntityId: "lead",
      dimensions: [{ fieldId: "lead.source_name", alias: "Lead Source" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Lead Count" }],
      chartType: "bar",
      confidenceReason: "Aggregating leads by source_name",
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, true, "Valid ReportSpec must compile successfully");
    if (!compilation.valid) return;

    assert.equal(compilation.resolved.rootEntity.id, "lead");
    assert.equal(compilation.resolved.selectedFields.length, 2);
    assert.equal(compilation.resolved.groupBy?.length, 1);
    assert.equal(compilation.resolved.groupBy[0]?.fieldId, "lead.source_name");
  });

  // H. Invalid entity rejection
  test("H. rejects unknown primaryEntityId", () => {
    const spec: ReportSpec = {
      id: "spec_invalid_entity",
      title: "Invalid Report",
      description: "Test invalid entity",
      primaryEntityId: "non_existent_entity",
      measures: [{ fieldId: "id", aggregation: "count", alias: "Count" }],
      chartType: "table",
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, false);
    if (compilation.valid) return;

    assert.ok(compilation.errors.some((e) => e.code === "UNKNOWN_ENTITY"));
  });

  // I. Invalid field rejection
  test("I. rejects unknown field on root entity", () => {
    const spec: ReportSpec = {
      id: "spec_invalid_field",
      title: "Invalid Field Report",
      description: "Test invalid field",
      primaryEntityId: "lead",
      dimensions: [{ fieldId: "lead.completely_bogus_field" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
      chartType: "table",
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, false);
    if (compilation.valid) return;

    assert.ok(compilation.errors.some((e) => e.code === "UNKNOWN_FIELD"));
  });

  // J. Invalid relationship rejection
  test("J. rejects unknown relationshipPathId", () => {
    const spec: ReportSpec = {
      id: "spec_invalid_rel",
      title: "Invalid Rel Report",
      description: "Test invalid relationship",
      primaryEntityId: "lead",
      dimensions: [
        {
          fieldId: "user.first_name",
          relationshipPathId: "lead->mars_rover",
        },
      ],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
      chartType: "table",
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, false);
    if (compilation.valid) return;

    assert.ok(compilation.errors.some((e) => e.code === "UNKNOWN_RELATIONSHIP"));
  });

  // K. Invalid aggregation rejection
  test("K. rejects mathematical aggregation (SUM/AVG) on non-numeric fields", () => {
    const specSumOnText: ReportSpec = {
      id: "spec_sum_text",
      title: "Invalid Sum",
      description: "Attempting SUM on city",
      primaryEntityId: "lead",
      measures: [{ fieldId: "lead.city", aggregation: "sum", alias: "Sum City" }],
      chartType: "table",
    };

    const compSum = ReportSpecCompiler.compile(specSumOnText, catalog);
    assert.equal(compSum.valid, false);
    if (compSum.valid) return;
    assert.ok(compSum.errors.some((e) => e.code === "INCOMPATIBLE_AGGREGATION"));

    const specAvgOnDate: ReportSpec = {
      id: "spec_avg_date",
      title: "Invalid Avg",
      description: "Attempting AVG on created_at",
      primaryEntityId: "lead",
      measures: [{ fieldId: "lead.created_at", aggregation: "avg", alias: "Avg Date" }],
      chartType: "table",
    };

    const compAvg = ReportSpecCompiler.compile(specAvgOnDate, catalog);
    assert.equal(compAvg.valid, false);
    if (compAvg.valid) return;
    assert.ok(compAvg.errors.some((e) => e.code === "INCOMPATIBLE_AGGREGATION"));
  });

  // L. COUNT aggregation planning & rendering
  test("L. plans and renders COUNT aggregation", () => {
    const spec: ReportSpec = {
      id: "spec_count_leads",
      title: "Total Leads",
      description: "Count of leads",
      primaryEntityId: "lead",
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Lead Count" }],
      chartType: "table",
    };

    const comp = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(comp.valid, true);
    if (!comp.valid) return;

    const plan = QueryPlanner.plan(comp.resolved);
    const sql = SqlRenderer.render(plan, false);

    assert.ok(sql.includes('COUNT("t0_lead"."id") AS "Lead Count"'));
    const safety = validateReadOnlySql(sql);
    assert.equal(safety.allowed, true);
  });

  // M. SUM aggregation planning & rendering
  test("M. plans and renders SUM aggregation on numeric currency measure", () => {
    const spec: ReportSpec = {
      id: "spec_sum_revenue",
      title: "Total Revenue",
      description: "Total deal value",
      primaryEntityId: "deal",
      measures: [{ fieldId: "deal.estimated_value", aggregation: "sum", alias: "Total Revenue" }],
      chartType: "table",
    };

    const comp = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(comp.valid, true);
    if (!comp.valid) return;

    const plan = QueryPlanner.plan(comp.resolved);
    const sql = SqlRenderer.render(plan, false);

    assert.ok(sql.includes('SUM("t0_deal"."estimated_value") AS "Total Revenue"'));
    const safety = validateReadOnlySql(sql);
    assert.equal(safety.allowed, true);
  });

  // N. AVG aggregation planning & rendering
  test("N. plans and renders AVG aggregation", () => {
    const spec: ReportSpec = {
      id: "spec_avg_deal",
      title: "Average Deal Size",
      description: "Average deal value",
      primaryEntityId: "deal",
      measures: [{ fieldId: "deal.estimated_value", aggregation: "avg", alias: "Avg Deal Size" }],
      chartType: "table",
    };

    const comp = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(comp.valid, true);
    if (!comp.valid) return;

    const plan = QueryPlanner.plan(comp.resolved);
    const sql = SqlRenderer.render(plan, false);

    assert.ok(sql.includes('AVG("t0_deal"."estimated_value") AS "Avg Deal Size"'));
    const safety = validateReadOnlySql(sql);
    assert.equal(safety.allowed, true);
  });

  // O. COUNT DISTINCT aggregation
  test("O. plans and renders COUNT DISTINCT aggregation", () => {
    const spec: ReportSpec = {
      id: "spec_distinct_cities",
      title: "Unique Cities",
      description: "Count of unique cities with leads",
      primaryEntityId: "lead",
      measures: [{ fieldId: "lead.city", aggregation: "count_distinct", alias: "Unique Cities" }],
      chartType: "table",
    };

    const comp = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(comp.valid, true);
    if (!comp.valid) return;

    const plan = QueryPlanner.plan(comp.resolved);
    const sql = SqlRenderer.render(plan, false);

    assert.ok(sql.includes('COUNT(DISTINCT "t0_lead"."city") AS "Unique Cities"'));
    const safety = validateReadOnlySql(sql);
    assert.equal(safety.allowed, true);
  });

  // P. DATE_TRUNC time dimension grouping
  test("P. plans and renders DATE_TRUNC time dimension grouping", () => {
    const spec: ReportSpec = {
      id: "spec_leads_over_time",
      title: "Leads Over Time",
      description: "Monthly lead creation count",
      primaryEntityId: "lead",
      timeDimension: {
        fieldId: "lead.created_at",
        grain: "month",
        alias: "Creation Month",
      },
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Lead Count" }],
      chartType: "line",
    };

    const comp = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(comp.valid, true);
    if (!comp.valid) return;

    const plan = QueryPlanner.plan(comp.resolved);
    const sql = SqlRenderer.render(plan, false);

    assert.ok(sql.includes("DATE_TRUNC('month', \"t0_lead\".\"created_at\") AS \"Creation Month\""));
    assert.ok(sql.includes('GROUP BY DATE_TRUNC(\'month\', "t0_lead"."created_at")'));
    const safety = validateReadOnlySql(sql);
    assert.equal(safety.allowed, true);
  });

  // Q. GROUP BY with related dimension (Leads by Stage)
  test("Q. plans and renders multi-table JOIN with GROUP BY (Leads by Stage)", () => {
    const spec: ReportSpec = {
      id: "spec_leads_by_stage",
      title: "Leads by Stage",
      description: "Lead counts grouped by pipeline stage name",
      primaryEntityId: "lead",
      dimensions: [
        {
          fieldId: "pipeline_stage.name",
          relationshipPathId: "lead->pipeline_stage",
          alias: "Stage Name",
        },
      ],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Lead Count" }],
      chartType: "bar",
    };

    const comp = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(comp.valid, true);
    if (!comp.valid) return;

    const plan = QueryPlanner.plan(comp.resolved);
    const sql = SqlRenderer.render(plan, false);

    // Verify JOIN to pipeline_stage
    assert.ok(sql.includes('JOIN "public"."pipeline_stage"'));
    // Verify SELECT expressions
    assert.ok(sql.includes('AS "Stage Name"'));
    assert.ok(sql.includes('COUNT("t0_lead"."id") AS "Lead Count"'));
    // Verify GROUP BY clause
    assert.ok(sql.includes('GROUP BY "t1_pipeline_stage"."name"'));

    const safety = validateReadOnlySql(sql);
    assert.equal(safety.allowed, true);
  });

  // R. Backward compatibility with existing detail reports
  test("R. preserves exact behavior and output for non-aggregated detail reports", () => {
    const detailReport: ReportDefinition = {
      id: "test_detail_report",
      name: "Detail Report",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [
        { fieldId: "lead.id", alias: "Lead ID" },
        { fieldId: "lead.city", alias: "City" },
        { fieldId: "user.first_name", alias: "Owner First Name", relationshipPathId: "lead->user" },
      ],
      filters: [
        {
          fieldId: "lead.city",
          operator: "equals",
          values: ["Mumbai"],
        },
      ],
      sorting: [
        {
          fieldId: "lead.id",
          direction: "desc",
        },
      ],
      limit: 50,
    };

    const validation = ReportValidator.validate(detailReport, catalog);
    assert.equal(validation.valid, true);
    if (!validation.valid) return;

    const plan = QueryPlanner.plan(validation.resolved);

    // Verify no GROUP BY exists on detail report
    assert.equal(plan.groupBy, undefined);
    assert.equal(plan.selects[0]?.aggregation, undefined);
    assert.equal(plan.selects[0]?.timeGrain, undefined);

    const sql = SqlRenderer.render(plan, true);

    // Must be standard SELECT ... FROM ... JOIN ... WHERE ... ORDER BY ... LIMIT ...
    assert.ok(sql.startsWith("SELECT\n"));
    assert.ok(sql.includes('FROM "public"."leads" AS "t0_lead"'));
    assert.ok(sql.includes('JOIN "public"."users"'));
    assert.ok(sql.includes('WHERE "t0_lead"."city" = $1'));
    assert.ok(sql.includes('ORDER BY "t0_lead"."id" DESC'));
    assert.ok(!sql.includes("GROUP BY"));
    assert.ok(sql.includes("LIMIT 51")); // overFetchLimit: 50 + 1 = 51

    const safety = validateReadOnlySql(sql);
    assert.equal(safety.allowed, true);
  });
});
