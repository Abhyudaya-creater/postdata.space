import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { KylasSemanticCatalogBuilder } from "../services/api/src/semantic/kylas-catalog-builder.js";
import { ReportValidator } from "../services/api/src/reporting/report-validator.js";
import { QueryPlanner } from "../services/api/src/reporting/query-planner.js";
import { SqlRenderer } from "../services/api/src/reporting/sql-renderer.js";
import { templateToReportDefinition } from "../services/api/src/reporting/templates.js";
import { sampleSchemaCatalog } from "./fixtures/sample-schema.js";
import type { ReportDefinition } from "../packages/shared/src/reporting.js";

describe("Phase 1D: ReportValidator", () => {
  const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);

  test("validates a simple root entity report definition", () => {
    const report: ReportDefinition = {
      id: "simple_leads_report",
      name: "Simple Leads Report",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [
        { fieldId: "lead.id" },
        { fieldId: "lead.first_name" },
        { fieldId: "lead.created_at" },
      ],
      limit: 50,
    };

    const validation = ReportValidator.validate(report, catalog);
    assert.equal(validation.valid, true);
    if (!validation.valid) return;

    assert.equal(validation.resolved.rootEntity.id, "lead");
    assert.equal(validation.resolved.selectedFields.length, 3);
    assert.equal(validation.resolved.effectiveLimit, 50);
    assert.equal(validation.resolved.effectiveOffset, 0);
  });

  test("validates multi-table report definitions with verified relationships", () => {
    const report: ReportDefinition = {
      id: "multi_join_report",
      name: "Multi-Join Report",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [
        { fieldId: "lead.id" },
        { fieldId: "lead.first_name" },
        { fieldId: "user.first_name", relationshipPathId: "lead->user" },
        { fieldId: "pipeline.name", relationshipPathId: "lead->pipeline" },
        { fieldId: "pipeline_stage.name", relationshipPathId: "lead->pipeline_stage" },
      ],
    };

    const validation = ReportValidator.validate(report, catalog);
    assert.equal(validation.valid, true);
    if (!validation.valid) return;

    assert.equal(validation.resolved.selectedFields.length, 5);
    assert.equal(validation.resolved.selectedFields[2]?.relationshipPath?.id, "lead->user");
    assert.equal(validation.resolved.selectedFields[3]?.relationshipPath?.id, "lead->pipeline");
    assert.equal(validation.resolved.selectedFields[4]?.relationshipPath?.id, "lead->pipeline_stage");
  });

  test("validates multi-hop conversion relationship path (lead->deal_via_conversion)", () => {
    const report: ReportDefinition = {
      id: "conversion_report",
      name: "Conversion Report",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [
        { fieldId: "lead.id" },
        { fieldId: "deal.name", relationshipPathId: "lead->deal_via_conversion" },
      ],
    };

    const validation = ReportValidator.validate(report, catalog);
    assert.equal(validation.valid, true);
    if (!validation.valid) return;

    const dealField = validation.resolved.selectedFields[1];
    assert.ok(dealField);
    assert.equal(dealField.relationshipPath?.id, "lead->deal_via_conversion");
    assert.equal(dealField.relationshipPath.steps.length, 2);
  });

  test("rejects one-to-many relationship paths without aggregation", () => {
    const report: ReportDefinition = {
      id: "invalid_one_to_many_report",
      name: "Invalid One-To-Many Report",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [
        { fieldId: "lead.id" },
        { fieldId: "call_log.id", relationshipPathId: "lead->call_logs" },
      ],
    };

    const validation = ReportValidator.validate(report, catalog);
    assert.equal(validation.valid, false);
    if (validation.valid) return;

    assert.ok(validation.errors.some((e) => e.code === "ONE_TO_MANY_RELATIONSHIP"));
    assert.ok(
      validation.errors.some((e) =>
        e.message.includes("One-to-many relationships without aggregation are not permitted"),
      ),
    );
  });

  test("rejects unknown root entity", () => {
    const report: ReportDefinition = {
      id: "unknown_root_report",
      name: "Unknown Root Report",
      version: "1.0.0",
      rootEntityId: "non_existent_entity",
      selectedFields: [{ fieldId: "id" }],
    };

    const validation = ReportValidator.validate(report, catalog);
    assert.equal(validation.valid, false);
    if (validation.valid) return;

    assert.ok(validation.errors.some((e) => e.code === "UNKNOWN_ROOT_ENTITY"));
  });

  test("rejects empty selectedFields", () => {
    const report: ReportDefinition = {
      id: "empty_fields_report",
      name: "Empty Fields Report",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [],
    };

    const validation = ReportValidator.validate(report, catalog);
    assert.equal(validation.valid, false);
    if (validation.valid) return;

    assert.ok(validation.errors.some((e) => e.code === "EMPTY_SELECTED_FIELDS"));
  });

  test("rejects unknown field ID on root entity", () => {
    const report: ReportDefinition = {
      id: "bad_field_report",
      name: "Bad Field Report",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [{ fieldId: "lead.non_existent_column" }],
    };

    const validation = ReportValidator.validate(report, catalog);
    assert.equal(validation.valid, false);
    if (validation.valid) return;

    assert.ok(validation.errors.some((e) => e.code === "UNKNOWN_FIELD"));
  });

  test("validates declarative filter operators and parameter counts", () => {
    // Valid filters
    const validReport: ReportDefinition = {
      id: "filtered_report",
      name: "Filtered Report",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [{ fieldId: "lead.id" }],
      filters: [
        { fieldId: "lead.created_at", operator: "between", values: ["2026-09-01", "2026-09-30"] },
        { fieldId: "lead.source_name", operator: "in", values: ["Google Ads", "Organic"] },
        { fieldId: "lead.first_name", operator: "starts_with", values: ["Amit"] },
        { fieldId: "lead.last_name", operator: "is_not_null", values: [] },
      ],
    };

    const validResult = ReportValidator.validate(validReport, catalog);
    assert.equal(validResult.valid, true);

    // Invalid 'between' with only 1 value
    const badBetweenReport: ReportDefinition = {
      ...validReport,
      filters: [{ fieldId: "lead.created_at", operator: "between", values: ["2026-09-01"] }],
    };
    const badBetweenResult = ReportValidator.validate(badBetweenReport, catalog);
    assert.equal(badBetweenResult.valid, false);
    if (!badBetweenResult.valid) {
      assert.ok(badBetweenResult.errors.some((e) => e.code === "INVALID_FILTER_VALUES"));
    }

    // Invalid 'in' with empty values array
    const badInReport: ReportDefinition = {
      ...validReport,
      filters: [{ fieldId: "lead.source_name", operator: "in", values: [] }],
    };
    const badInResult = ReportValidator.validate(badInReport, catalog);
    assert.equal(badInResult.valid, false);
    if (!badInResult.valid) {
      assert.ok(badInResult.errors.some((e) => e.code === "INVALID_FILTER_VALUES"));
    }
  });

  test("validates sorting and clamps limit correctly", () => {
    const report: ReportDefinition = {
      id: "sorted_clamped_report",
      name: "Sorted Clamped Report",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [{ fieldId: "lead.id" }],
      sorting: [
        { fieldId: "lead.created_at", direction: "desc" },
        { fieldId: "user.first_name", direction: "asc", relationshipPathId: "lead->user" },
      ],
      limit: 50_000, // Should be clamped to 10,000
      offset: 10,
    };

    const validation = ReportValidator.validate(report, catalog);
    assert.equal(validation.valid, true);
    if (!validation.valid) return;

    assert.equal(validation.resolved.sorting.length, 2);
    assert.equal(validation.resolved.effectiveLimit, 10_000);
    assert.equal(validation.resolved.effectiveOffset, 10);
  });
});

describe("Phase 1D: QueryPlanner & SqlRenderer", () => {
  const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);

  test("generates deterministic query plan with de-duplicated joins", () => {
    const report: ReportDefinition = {
      id: "dedup_join_report",
      name: "De-duplicated Join Report",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [
        { fieldId: "lead.id" },
        { fieldId: "lead.first_name" },
        // Two fields sharing the same relationship path "lead->user"
        { fieldId: "user.first_name", relationshipPathId: "lead->user" },
        { fieldId: "user.last_name", relationshipPathId: "lead->user" },
        // Field with relationship "lead->pipeline"
        { fieldId: "pipeline.name", relationshipPathId: "lead->pipeline" },
      ],
    };

    const validation = ReportValidator.validate(report, catalog);
    assert.equal(validation.valid, true);
    if (!validation.valid) return;

    const plan = QueryPlanner.plan(validation.resolved);

    // Root table
    assert.equal(plan.rootTable.schema, "public");
    assert.equal(plan.rootTable.table, "leads");
    assert.equal(plan.rootTable.alias, "t0_lead");

    // Check joins: exactly 2 joins (1 for users, 1 for pipeline), NOT 3!
    assert.equal(plan.joins.length, 2);
    const userJoins = plan.joins.filter((j) => j.entityId === "user");
    assert.equal(userJoins.length, 1);
    assert.equal(userJoins[0]?.table, "users");
    assert.equal(userJoins[0]?.on[0]?.leftTableAlias, "t0_lead");
    assert.equal(userJoins[0]?.on[0]?.leftColumn, "owner_id");
    assert.equal(userJoins[0]?.on[0]?.rightColumn, "id");

    const pipelineJoins = plan.joins.filter((j) => j.entityId === "pipeline");
    assert.equal(pipelineJoins.length, 1);
    assert.equal(pipelineJoins[0]?.table, "pipeline");

    // Check selects: 5 fields
    assert.equal(plan.selects.length, 5);
    assert.equal(plan.selects[2]?.tableAlias, userJoins[0]?.alias);
    assert.equal(plan.selects[3]?.tableAlias, userJoins[0]?.alias);
    assert.equal(plan.selects[4]?.tableAlias, pipelineJoins[0]?.alias);
  });

  test("generates multi-hop join steps for conversions", () => {
    const report: ReportDefinition = {
      id: "conversion_plan_report",
      name: "Conversion Plan Report",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [
        { fieldId: "lead.id" },
        { fieldId: "deal.name", relationshipPathId: "lead->deal_via_conversion" },
      ],
    };

    const validation = ReportValidator.validate(report, catalog);
    assert.equal(validation.valid, true);
    if (!validation.valid) return;

    const plan = QueryPlanner.plan(validation.resolved);

    // Should contain 2 joins: intermediate junction (leads_deals_conversions) and final table (deals)
    assert.equal(plan.joins.length, 2);
    assert.equal(plan.joins[0]?.table, "leads_deals_conversions");
    assert.equal(plan.joins[1]?.table, "deals");
    assert.equal(plan.joins[1]?.entityId, "deal");
  });

  test("renders valid parameterized SQL without concatenation of filter values", () => {
    const maliciousPayload = "'; DROP TABLE leads; --";

    const report: ReportDefinition = {
      id: "injection_safety_report",
      name: "Injection Safety Report",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [{ fieldId: "lead.id" }, { fieldId: "lead.first_name" }],
      filters: [
        { fieldId: "lead.first_name", operator: "equals", values: [maliciousPayload] },
        { fieldId: "lead.created_at", operator: "between", values: ["2026-09-01", "2026-09-30"] },
      ],
      sorting: [{ fieldId: "lead.id", direction: "asc" }],
      limit: 100,
    };

    const validation = ReportValidator.validate(report, catalog);
    assert.equal(validation.valid, true);
    if (!validation.valid) return;

    const plan = QueryPlanner.plan(validation.resolved);
    const sql = SqlRenderer.render(plan, true);

    // Verify parameter array holds the exact values
    assert.deepEqual(plan.parameters, [maliciousPayload, "2026-09-01", "2026-09-30"]);

    // Verify the SQL uses parameter placeholders $1, $2, $3 and does NOT contain the injection string
    assert.ok(sql.includes('"first_name" = $1'));
    assert.ok(sql.includes('"created_at" BETWEEN $2 AND $3'));
    assert.ok(!sql.includes("DROP TABLE"));
    assert.ok(!sql.includes("malicious"));
    assert.ok(sql.includes("LIMIT 101")); // overfetch by 1 for truncation check
  });
});

describe("Phase 1D: Acceptance Template (Amura 17-column report)", () => {
  const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);

  test("converts template_amura_17_leads into an executable ReportDefinition", () => {
    const template = catalog.templates.find((t) => t.id === "template_amura_17_leads");
    assert.ok(template);

    const definition = templateToReportDefinition(template, { limit: 500 });

    assert.equal(definition.id, "report_template_amura_17_leads");
    assert.equal(definition.rootEntityId, "lead");
    assert.equal(definition.selectedFields.length, 17);
    assert.equal(definition.limit, 500);

    // Validate using the generic ReportValidator
    const validation = ReportValidator.validate(definition, catalog);
    assert.equal(validation.valid, true);
    if (!validation.valid) return;

    assert.equal(validation.resolved.selectedFields.length, 17);

    // Plan using the generic QueryPlanner
    const plan = QueryPlanner.plan(validation.resolved);
    assert.equal(plan.selects.length, 17);

    // Render using SqlRenderer
    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.startsWith("SELECT"));
    assert.ok(sql.includes('FROM "public"."leads" AS "t0_lead"'));
    assert.ok(sql.includes('JOIN "public"."users"'));
    assert.ok(sql.includes('JOIN "public"."pipeline"'));
    assert.ok(sql.includes('JOIN "public"."pipeline_stage"'));
    assert.ok(sql.includes('JOIN "public"."leads_deals_conversions"'));
    assert.ok(sql.includes('JOIN "public"."deals"'));
    assert.ok(sql.includes("LIMIT 501"));
  });
});

describe("Phase 2 Backend: Deterministic Column Ordering & Truncation Semantics", () => {
  const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);

  test("preserves exact user-specified selectedFields order and aliases regardless of physical table order", () => {
    // Deliberately specify fields in non-physical, mixed entity order with custom aliases
    const report: ReportDefinition = {
      id: "ordered_report",
      name: "Ordered Report",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [
        { fieldId: "lead.last_name", alias: "Family Name" },
        { fieldId: "user.first_name", alias: "Owner First", relationshipPathId: "lead->user" },
        { fieldId: "lead.created_at", alias: "Creation Timestamp" },
        { fieldId: "lead.id", alias: "Lead Number" },
      ],
      limit: 25,
    };

    const validation = ReportValidator.validate(report, catalog);
    assert.equal(validation.valid, true);
    if (!validation.valid) return;

    assert.equal(validation.resolved.selectedFields.length, 4);
    assert.equal(validation.resolved.selectedFields[0]?.fieldId, "lead.last_name");
    assert.equal(validation.resolved.selectedFields[0]?.displayName, "Family Name");
    assert.equal(validation.resolved.selectedFields[1]?.fieldId, "user.first_name");
    assert.equal(validation.resolved.selectedFields[1]?.displayName, "Owner First");
    assert.equal(validation.resolved.selectedFields[2]?.fieldId, "lead.created_at");
    assert.equal(validation.resolved.selectedFields[2]?.displayName, "Creation Timestamp");
    assert.equal(validation.resolved.selectedFields[3]?.fieldId, "lead.id");
    assert.equal(validation.resolved.selectedFields[3]?.displayName, "Lead Number");

    const plan = QueryPlanner.plan(validation.resolved);
    assert.equal(plan.selects.length, 4);
    // Verifies that plan.selects order matches exact selectedFields order
    assert.equal(plan.selects[0]?.fieldId, "lead.last_name");
    assert.equal(plan.selects[0]?.displayName, "Family Name");
    assert.equal(plan.selects[1]?.fieldId, "user.first_name");
    assert.equal(plan.selects[1]?.displayName, "Owner First");
    assert.equal(plan.selects[2]?.fieldId, "lead.created_at");
    assert.equal(plan.selects[2]?.displayName, "Creation Timestamp");
    assert.equal(plan.selects[3]?.fieldId, "lead.id");
    assert.equal(plan.selects[3]?.displayName, "Lead Number");

    const sql = SqlRenderer.render(plan, true);
    // First selected column in SQL must be last_name, not id or created_at
    const selectLine = sql.split("\nFROM")[0] ?? "";
    const col0Pos = selectLine.indexOf('"last_name"');
    const col1Pos = selectLine.indexOf('"first_name"');
    const col2Pos = selectLine.indexOf('"created_at"');
    const col3Pos = selectLine.indexOf('"id"');
    assert.ok(col0Pos < col1Pos, "last_name must precede first_name in SELECT");
    assert.ok(col1Pos < col2Pos, "first_name must precede created_at in SELECT");
    assert.ok(col2Pos < col3Pos, "created_at must precede id in SELECT");
  });

  test("enforces resource protection and over-fetch for truncation detection", () => {
    // Default limit
    const reportDefault: ReportDefinition = {
      id: "limit_default",
      name: "Default Limit",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [{ fieldId: "lead.id" }],
    };
    const valDefault = ReportValidator.validate(reportDefault, catalog);
    assert.equal(valDefault.valid, true);
    if (valDefault.valid) {
      assert.equal(valDefault.resolved.effectiveLimit, 1_000);
      const plan = QueryPlanner.plan(valDefault.resolved);
      const sql = SqlRenderer.render(plan, true);
      assert.ok(sql.includes("LIMIT 1001"));
    }

    // Explicit custom limit
    const reportCustom: ReportDefinition = {
      id: "limit_custom",
      name: "Custom Limit",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [{ fieldId: "lead.id" }],
      limit: 200,
    };
    const valCustom = ReportValidator.validate(reportCustom, catalog);
    assert.equal(valCustom.valid, true);
    if (valCustom.valid) {
      assert.equal(valCustom.resolved.effectiveLimit, 200);
      const plan = QueryPlanner.plan(valCustom.resolved);
      const sql = SqlRenderer.render(plan, true);
      assert.ok(sql.includes("LIMIT 201"));
    }

    // Clamped limit at 10,000 maximum
    const reportClamped: ReportDefinition = {
      id: "limit_clamped",
      name: "Clamped Limit",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [{ fieldId: "lead.id" }],
      limit: 50_000,
    };
    const valClamped = ReportValidator.validate(reportClamped, catalog);
    assert.equal(valClamped.valid, true);
    if (valClamped.valid) {
      assert.equal(valClamped.resolved.effectiveLimit, 10_000);
      const plan = QueryPlanner.plan(valClamped.resolved);
      const sql = SqlRenderer.render(plan, true);
      assert.ok(sql.includes("LIMIT 10001"));
    }
  });
});
