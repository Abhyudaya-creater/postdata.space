import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { ReportSpec } from "../packages/shared/src/ai.js";
import {
  getReachableEntities,
  getReachableFields,
  resolveRelationshipPath,
} from "../packages/shared/src/report-builder.js";
import { KylasSemanticCatalogBuilder } from "../services/api/src/semantic/kylas-catalog-builder.js";
import { ReportSpecCompiler } from "../services/api/src/ai/reportspec-compiler.js";
import { ReportValidator } from "../services/api/src/reporting/report-validator.js";
import { QueryPlanner } from "../services/api/src/reporting/query-planner.js";
import { SqlRenderer } from "../services/api/src/reporting/sql-renderer.js";
import { sampleSchemaCatalog } from "./fixtures/sample-schema.js";

describe("Custom Report Builder Multi-Entity & Governed Join Support", () => {
  const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);

  // A. Relationship Discovery
  test("1. Primary Product discovers related Deal (distance 1)", () => {
    const reachable = getReachableEntities(catalog, "product", 3);
    const dealReachable = reachable.find((r) => r.entityId === "deal");
    assert.ok(dealReachable, "Deal must be reachable from Product");
    assert.equal(dealReachable?.distance, 1);
    assert.equal(dealReachable?.relationshipPath?.id, "product->deal");
  });

  test("2. Primary Product discovers Pipeline Stage through verified multi-hop path (distance 2)", () => {
    const reachable = getReachableEntities(catalog, "product", 3);
    const stageReachable = reachable.find((r) => r.entityId === "pipeline_stage");
    assert.ok(stageReachable, "Pipeline Stage must be reachable from Product via Deal");
    assert.equal(stageReachable?.distance, 2);
    assert.equal(stageReachable?.relationshipPath?.steps.length, 3);
    assert.ok(stageReachable?.pathLabel.includes("Product → Deal → Pipeline Stage"));
  });

  test("3. Unreachable nonexistent paths are safely handled", () => {
    const relPath = resolveRelationshipPath(catalog, "product", "nonexistent_entity");
    assert.equal(relPath, undefined, "Nonexistent entity path must resolve to undefined");
  });

  // B. Field Selection
  test("4-7. Reachable fields include Product, Deal, and Pipeline Stage fields and allow search", () => {
    const fields = getReachableFields(catalog, "product", 3);
    const productField = fields.find((f) => f.fieldId === "product.name");
    const dealField = fields.find((f) => f.fieldId === "deal.estimated_value");
    const stageField = fields.find((f) => f.fieldId === "pipeline_stage.name");

    assert.ok(productField, "Product field must be present");
    assert.equal(productField?.isRelated, false);

    assert.ok(dealField, "Deal field must be present");
    assert.equal(dealField?.isRelated, true);
    assert.equal(dealField?.distance, 1);

    assert.ok(stageField, "Pipeline Stage field must be present");
    assert.equal(stageField?.isRelated, true);
    assert.equal(stageField?.distance, 2);

    // Search simulation
    const searchMatches = fields.filter((f) =>
      f.displayName.toLowerCase().includes("stage") ||
      f.entityDisplayName.toLowerCase().includes("stage") ||
      f.pathLabel.toLowerCase().includes("stage")
    );
    assert.ok(searchMatches.length > 0, "Search for 'stage' must return reachable stage fields");
  });

  // C. ReportSpec & Compilation
  test("8-10. Product + Pipeline Stage + Deal Value compiles into valid ReportSpec and QueryPlan", () => {
    const spec: ReportSpec = {
      id: "spec_product_deal_stage",
      title: "Product Pipeline by Stage",
      description: "Revenue per product and pipeline stage",
      primaryEntityId: "product",
      chartType: "column",
      dimensions: [
        { fieldId: "product.name", alias: "Product Name" },
        { fieldId: "pipeline_stage.name", alias: "Pipeline Stage Name" },
      ],
      measures: [
        {
          fieldId: "deal.estimated_value",
          aggregation: "sum",
          alias: "Total Deal Value",
        },
      ],
      limit: 100,
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, true, "Compilation must succeed for multi-hop ReportSpec");
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.equal(plan.rootTable.table, "products");
    assert.ok(plan.joins.length >= 2, "Must generate joins for deal and pipeline_stage");

    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes(`FROM "public"."products"`));
    assert.ok(sql.includes(`LEFT JOIN "public"."deals"`));
    assert.ok(sql.includes(`LEFT JOIN "public"."pipeline_stage"`));
    assert.ok(sql.includes(`SUM(`));
    assert.ok(sql.includes(`GROUP BY`));
  });

  // D. Multi-hop: Lead -> Deal -> Pipeline Stage (via Conversion)
  test("11-12. Lead -> Deal -> Pipeline Stage multi-hop traversal compiles cleanly", () => {
    const relPath = resolveRelationshipPath(catalog, "lead", "pipeline_stage");
    assert.ok(relPath, "Lead must resolve path to pipeline_stage");

    const spec: ReportSpec = {
      id: "spec_lead_converted_stage",
      title: "Converted Deals by Pipeline Stage",
      description: "Deals converted from leads by stage",
      primaryEntityId: "lead",
      chartType: "bar",
      dimensions: [
        { fieldId: "lead.source_name", alias: "Lead Source" },
        { fieldId: "pipeline_stage.name", alias: "Deal Stage" },
      ],
      measures: [
        { fieldId: "deal.estimated_value", aggregation: "sum", alias: "Pipeline Value" },
      ],
      limit: 50,
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes(`FROM "public"."leads"`));
    assert.ok(sql.includes(`"public"."pipeline_stage"`));
  });

  // E. Filters on Related Entities
  test("13. Filter on related entity (e.g. Owner = 'Amit' or Stage = 'Won') is accepted", () => {
    const spec: ReportSpec = {
      id: "spec_filtered_rel",
      title: "Active Leads by Amit",
      description: "Leads filtered by related owner",
      primaryEntityId: "lead",
      chartType: "column",
      dimensions: [{ fieldId: "lead.source_name", alias: "Lead Source" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
      filters: [
        {
          fieldId: "user.first_name",
          operator: "equals",
          values: ["Amit"],
        },
      ],
      limit: 100,
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.equal(plan.where.length, 1);
    assert.equal(plan.parameters.length, 1);
    assert.equal(plan.parameters[0], "Amit");

    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes(`WHERE`));
    assert.ok(sql.includes(`"first_name" = $1`));
  });

  test("14. Filter with invalid nonexistent relationship is rejected", () => {
    const spec: ReportSpec = {
      id: "spec_invalid_filter",
      title: "Invalid Filter",
      description: "Invalid filter test",
      primaryEntityId: "lead",
      chartType: "table",
      dimensions: [{ fieldId: "lead.source_name", alias: "Source" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total" }],
      filters: [
        {
          fieldId: "unrelated.secret",
          operator: "equals",
          values: ["test"],
        },
      ],
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, false);
    assert.ok(compilation.errors.some((e) => e.code === "UNKNOWN_FIELD" || e.code === "NO_RELATIONSHIP_PATH"));
  });

  // F. Sorting on Related Measures & Top-N
  test("15-16. Sorting on related measure and Top-N limit works", () => {
    const spec: ReportSpec = {
      id: "spec_top_products",
      title: "Top Products by Deal Value",
      description: "Top 5 products by total revenue",
      primaryEntityId: "product",
      chartType: "column",
      dimensions: [{ fieldId: "product.name", alias: "Product Name" }],
      measures: [
        {
          fieldId: "deal.estimated_value",
          aggregation: "sum",
          alias: "Total Revenue",
        },
      ],
      sorting: [
        {
          fieldId: "deal.estimated_value",
          direction: "desc",
        },
      ],
      limit: 5,
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.equal(plan.limit, 5);
    assert.equal(plan.orderBy[0]?.columnAlias, "Total Revenue");
    assert.equal(plan.orderBy[0]?.direction, "DESC");

    const sql = SqlRenderer.render(plan, false);
    assert.ok(sql.includes(`ORDER BY "Total Revenue" DESC`));
    assert.ok(sql.includes(`LIMIT 5`));
    assert.ok(SqlRenderer.render(plan, true).includes(`LIMIT 6`));
  });

  // G. Acceptance Scenario 1: Product + Product Name + Pipeline Stage + SUM Deal Value
  test("21. Real Acceptance Test 1: Product Name + Pipeline Stage + SUM Deal Value", () => {
    const spec: ReportSpec = {
      id: "acceptance_product_report",
      title: "Product Revenue by Pipeline Stage",
      description: "Multi-entity report from Product root",
      primaryEntityId: "product",
      chartType: "column",
      dimensions: [
        { fieldId: "product.name", alias: "Product Name" },
        { fieldId: "pipeline_stage.name", alias: "Pipeline Stage" },
      ],
      measures: [
        { fieldId: "deal.estimated_value", aggregation: "sum", alias: "Deal Value" },
      ],
      limit: 100,
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    const sql = SqlRenderer.render(plan, true);

    // Verify correct SQL generation
    assert.ok(sql.includes(`SELECT`));
    assert.ok(sql.includes(`"Product Name"`));
    assert.ok(sql.includes(`"Pipeline Stage"`));
    assert.ok(sql.includes(`SUM(`) && sql.includes(`"Deal Value"`));
    assert.ok(sql.includes(`FROM "public"."products"`));
    assert.ok(sql.includes(`LEFT JOIN "public"."deals"`));
    assert.ok(sql.includes(`LEFT JOIN "public"."pipeline_stage"`));
    assert.ok(sql.includes(`GROUP BY`));
  });

  // H. Acceptance Scenario 2: Lead + Lead Source + Owner + Pipeline Stage + Lead Count + SUM Deal Value + Filter
  test("22. Real Acceptance Test 2: Lead Source + Owner + Pipeline Stage + Lead Count + SUM Deal Value + Filter Won", () => {
    const spec: ReportSpec = {
      id: "acceptance_lead_complex",
      title: "Comprehensive Lead & Conversion Performance",
      description: "Multi-entity report from Lead root",
      primaryEntityId: "lead",
      chartType: "bar",
      dimensions: [
        { fieldId: "lead.source_name", alias: "Lead Source" },
        { fieldId: "user.first_name", alias: "Owner" },
        { fieldId: "pipeline_stage.name", alias: "Pipeline Stage" },
      ],
      measures: [
        { fieldId: "lead.id", aggregation: "count", alias: "Lead Count" },
        { fieldId: "deal.estimated_value", aggregation: "sum", alias: "SUM Deal Value" },
      ],
      filters: [
        {
          fieldId: "pipeline_stage.name",
          operator: "equals",
          values: ["Won"],
        },
      ],
      limit: 100,
    };

    const compilation = ReportSpecCompiler.compile(spec, catalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    const sql = SqlRenderer.render(plan, true);

    assert.ok(sql.includes(`FROM "public"."leads"`));
    assert.ok(sql.includes(`LEFT JOIN "public"."users"`));
    assert.ok(sql.includes(`LEFT JOIN "public"."pipeline_stage"`));
    assert.ok(sql.includes(`LEFT JOIN "public"."leads_deals_conversions"`));
    assert.ok(sql.includes(`LEFT JOIN "public"."deals"`));
    assert.ok(sql.includes(`COUNT(`) && sql.includes(`"Lead Count"`));
    assert.ok(sql.includes(`SUM(`) && sql.includes(`"SUM Deal Value"`));
    assert.ok(sql.includes(`WHERE`));
  });

  // I. ReportValidator Compatibility
  test("23-26. ReportDefinition validation and backward compatibility", () => {
    const reportDef = {
      id: "def_multi_entity",
      name: "Product & Stage Report",
      version: "1.0.0" as const,
      rootEntityId: "product",
      selectedFields: [
        { fieldId: "product.name", alias: "Product Name" },
        { fieldId: "pipeline_stage.name", alias: "Stage Name" },
        { fieldId: "deal.estimated_value", alias: "Total Value", aggregation: "sum" as const },
      ],
      filters: [
        {
          fieldId: "pipeline_stage.name",
          operator: "equals" as const,
          values: ["Active"],
        },
      ],
      limit: 50,
    };

    const validation = ReportValidator.validate(reportDef, catalog);
    assert.equal(validation.valid, true);
    if (!validation.valid) return;

    assert.equal(validation.resolved.selectedFields.length, 3);
    assert.equal(validation.resolved.filters.length, 1);
  });
});
