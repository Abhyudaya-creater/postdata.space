import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { sampleSchemaCatalog } from "./fixtures/sample-schema.js";
import { KylasSemanticCatalogBuilder } from "../services/api/src/semantic/kylas-catalog-builder.js";
import {
  CANONICAL_AMURA_17_LEADS_PRESET,
  resolvePresetTemplate,
  buildReportDefinitionFromPreset,
} from "../services/api/src/semantic/preset-resolver.js";
import { ReportValidator } from "../services/api/src/reporting/report-validator.js";
import { QueryPlanner } from "../services/api/src/reporting/query-planner.js";
import { SqlRenderer } from "../services/api/src/reporting/sql-renderer.js";
import { templateToReportDefinition } from "../services/api/src/reporting/templates.js";
import type { SchemaCatalog } from "../packages/shared/src/discovery.js";
import type { ReportDefinition } from "../packages/shared/src/reporting.js";

describe("Preset Resolution & Acceptance Criteria", () => {
  // Test 1: Preset resolves successfully against a compatible semantic catalog
  test("1. preset resolves successfully against a compatible semantic catalog", () => {
    const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);
    const template = catalog.templates.find((t) => t.id === "template_amura_17_leads");

    assert.ok(template, "Amura 17-column preset template should exist in catalog");
    assert.equal(template.compatible, true, "Preset should be marked compatible on compatible catalog");
    assert.equal(template.missingFields, undefined, "missingFields should be undefined when compatible");
    assert.equal(template.fields.length, 17, "Preset should have exactly 17 resolved fields");

    // Convert to ReportDefinition
    const reportDef = templateToReportDefinition(template, { limit: 100 });
    assert.equal(reportDef.rootEntityId, "lead");
    assert.equal(reportDef.selectedFields.length, 17);

    // Validate using generic ReportValidator
    const validation = ReportValidator.validate(reportDef, catalog);
    assert.equal(validation.valid, true, "Report definition must pass semantic validation");
    if (!validation.valid) return;

    assert.equal(validation.resolved.selectedFields.length, 17);

    // Plan query
    const plan = QueryPlanner.plan(validation.resolved);
    assert.equal(plan.selects.length, 17);

    // Verify owner relationship joins on owner_id (not converted_by_id)
    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes('JOIN "public"."users"'));
    assert.ok(sql.includes('"owner_id" ='));
    assert.ok(!sql.includes('"converted_by_id" = "t4_user"'));
  });

  // Test 2: Preset fails cleanly against an incompatible catalog
  test("2. preset fails cleanly against an incompatible catalog", () => {
    // Clone sample catalog and remove medium_name column from leads table
    const incompatibleSchema: SchemaCatalog = structuredClone(sampleSchemaCatalog);
    const leadsTable = incompatibleSchema.schemas[0]?.tables.find((t) => t.name === "leads");
    assert.ok(leadsTable);
    leadsTable.fields = leadsTable.fields.filter((f) => f.column !== "medium_name");

    const catalog = KylasSemanticCatalogBuilder.build(incompatibleSchema);
    const template = catalog.templates.find((t) => t.id === "template_amura_17_leads");

    assert.ok(template);
    assert.equal(template.compatible, false, "Preset should be marked incompatible when medium_name is missing");
    assert.ok(Array.isArray(template.missingFields), "missingFields array must be populated");
    assert.ok(template.missingFields.includes("lead.medium_name"), "missingFields must report lead.medium_name");
    assert.ok(
      template.incompatibilityReason?.includes("lead.medium_name"),
      "incompatibilityReason must report lead.medium_name",
    );

    // templateToReportDefinition should throw clean descriptive error
    assert.throws(
      () => templateToReportDefinition(template),
      (err: Error) => {
        return (
          err.message.includes("incompatible with this connection") &&
          err.message.includes("lead.medium_name")
        );
      },
    );

    // If an unvalidated ReportDefinition referencing the missing field is validated, ReportValidator rejects it
    const invalidReport: ReportDefinition = {
      id: "test_invalid_preset",
      name: "Invalid Preset",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [
        { fieldId: "lead.id", alias: "Lead ID" },
        { fieldId: "lead.medium_name", alias: "Lead Medium" },
      ],
    };
    const val = ReportValidator.validate(invalidReport, catalog);
    assert.equal(val.valid, false);
    if (!val.valid) {
      assert.ok(val.errors.some((e) => e.message.includes("lead.medium_name")));
    }
  });

  // Test 3: Preset does not depend on generated semantic IDs
  test("3. preset does not depend on generated semantic IDs", () => {
    // Build catalog with custom prefixed entity IDs
    const customSchema: SchemaCatalog = structuredClone(sampleSchemaCatalog);
    const catalog = KylasSemanticCatalogBuilder.build(customSchema);

    // Manually rename entity IDs in the catalog to simulate an alternative ID generator
    for (const entity of catalog.entities) {
      const oldId = entity.id;
      entity.id = `tenant_entity_${oldId}`;
      for (const field of entity.fields) {
        field.entityId = entity.id;
        field.id = `${entity.id}.${field.name}`;
      }
      for (const rel of entity.relationships) {
        rel.fromEntityId = entity.id;
        rel.toEntityId = `tenant_entity_${rel.toEntityId}`;
        rel.id = `${rel.fromEntityId}->${rel.toEntityId}`;
      }
    }

    // Resolve canonical preset against this custom-ID catalog
    const resolved = resolvePresetTemplate(CANONICAL_AMURA_17_LEADS_PRESET, catalog);
    assert.equal(resolved.compatible, true, "Should resolve against custom entity IDs");
    assert.equal(resolved.primaryEntityId, "tenant_entity_lead");
    assert.equal(resolved.fields.length, 17);

    // Every fieldId should use the generated ID format
    for (const field of resolved.fields) {
      assert.ok(
        field.fieldId.startsWith("tenant_entity_"),
        `fieldId '${field.fieldId}' should use the generated entity ID prefix`,
      );
    }

    // Must validate successfully against the custom catalog
    const reportDef = buildReportDefinitionFromPreset(resolved);
    const val = ReportValidator.validate(reportDef, catalog);
    assert.equal(val.valid, true, "Report definition using resolved IDs must validate cleanly");
  });

  // Test 4: Custom reports still execute successfully
  test("4. custom reports still execute successfully", () => {
    const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);

    // Build arbitrary user-defined custom report
    const customReport: ReportDefinition = {
      id: "my_custom_report",
      name: "Ad-hoc Marketing Leads",
      version: "1.0.0",
      rootEntityId: "lead",
      selectedFields: [
        { fieldId: "lead.first_name", alias: "Given Name" },
        { fieldId: "lead.city", alias: "Location" },
        { fieldId: "user.first_name", alias: "Assigned Rep", relationshipPathId: "lead->user" },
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
          fieldId: "lead.first_name",
          direction: "asc",
        },
      ],
      limit: 250,
    };

    const val = ReportValidator.validate(customReport, catalog);
    assert.equal(val.valid, true, "Custom report must validate successfully");
    if (!val.valid) return;

    const plan = QueryPlanner.plan(val.resolved);
    assert.equal(plan.selects.length, 3);
    assert.equal(plan.where.length, 1);
    assert.equal(plan.orderBy.length, 1);
    assert.equal(plan.limit, 250);

    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes("LIMIT 251"));
    assert.ok(sql.includes('"t0_lead"."city" = $1'));
  });

  // Test 5: Aliases and column order remain deterministic
  test("5. aliases and column order remain deterministic", () => {
    const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);
    const template = catalog.templates.find((t) => t.id === "template_amura_17_leads");
    assert.ok(template);

    const reportDef = templateToReportDefinition(template);
    const expectedAliases = [
      "Lead ID",
      "Created At",
      "First Name",
      "Last Name",
      "Phone Numbers",
      "Emails",
      "City",
      "State",
      "Lead Source",
      "Lead Medium",
      "Campaign Name",
      "Sub Source",
      "Owner First Name",
      "Owner Last Name",
      "Pipeline Name",
      "Pipeline Stage Name",
      "Converted Deal Name",
    ];

    assert.equal(reportDef.selectedFields.length, 17);
    for (let i = 0; i < 17; i += 1) {
      assert.equal(
        reportDef.selectedFields[i]!.alias,
        expectedAliases[i],
        `Selected field at index ${i} must preserve alias '${expectedAliases[i]}'`,
      );
    }

    const val = ReportValidator.validate(reportDef, catalog);
    assert.equal(val.valid, true);
    if (!val.valid) return;

    const plan = QueryPlanner.plan(val.resolved);
    for (let i = 0; i < 17; i += 1) {
      assert.equal(
        plan.selects[i]!.displayName,
        expectedAliases[i],
        `Query plan select at index ${i} must have exact displayName '${expectedAliases[i]}'`,
      );
    }
  });

  // Test 6: NULL handling remains unchanged (LEFT JOIN semantics preserved)
  test("6. NULL handling remains unchanged with safe outer joins", () => {
    const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);
    const template = catalog.templates.find((t) => t.id === "template_amura_17_leads");
    assert.ok(template);

    const reportDef = templateToReportDefinition(template);
    const val = ReportValidator.validate(reportDef, catalog);
    assert.equal(val.valid, true);
    if (!val.valid) return;

    const plan = QueryPlanner.plan(val.resolved);
    const sql = SqlRenderer.render(plan, true);

    // Verify all joins are LEFT JOINs so unconverted leads or leads without owners are NOT dropped
    const joinMatches = sql.match(/LEFT JOIN/g) ?? [];
    assert.ok(joinMatches.length >= 4, "Must use LEFT JOIN for all auxiliary/conversion entities");
    assert.ok(!sql.includes("INNER JOIN"), "No INNER JOINs allowed to ensure rows with NULLs are preserved");
  });
});
