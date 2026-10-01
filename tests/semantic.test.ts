import test, { describe } from "node:test";
import assert from "node:assert/strict";
import type { SchemaCatalog } from "../packages/shared/src/discovery.js";
import {
  KylasSemanticCatalogBuilder,
  inferSemanticType,
} from "../services/api/src/semantic/kylas-catalog-builder.js";
import { sampleSchemaCatalog as fullSampleSchemaCatalog } from "./fixtures/sample-schema.js";

describe("inferSemanticType", () => {
  test("infers picklist when column is picklist name", () => {
    assert.equal(inferSemanticType("source_name", "character varying", true), "picklist");
    assert.equal(inferSemanticType("custom_status_name", "character varying", true), "picklist");
  });

  test("infers datetime and date correctly", () => {
    assert.equal(inferSemanticType("created_at", "timestamp without time zone", false), "datetime");
    assert.equal(inferSemanticType("due_date", "date", false), "date");
  });

  test("infers currency and numbers", () => {
    assert.equal(inferSemanticType("budget", "numeric(10,2)", false), "currency");
    assert.equal(inferSemanticType("estimated_value", "numeric", false), "currency");
    assert.equal(inferSemanticType("score", "numeric", false), "number");
    assert.equal(inferSemanticType("employee_count", "integer", false), "number");
  });

  test("infers email, phone, url", () => {
    assert.equal(inferSemanticType("personal_email", "character varying", false), "email");
    assert.equal(inferSemanticType("mobile_phone", "character varying", false), "phone");
    assert.equal(inferSemanticType("company_website", "character varying", false), "url");
  });
});

describe("KylasSemanticCatalogBuilder", () => {
  const sampleSchemaCatalog: SchemaCatalog = {
    connectorType: "postgresql",
    schemaVersion: "1.0.0",
    discoveredAt: "2026-09-29T12:00:00.000Z",
    database: "kylas_crm_prod",
    serverVersion: "PostgreSQL 14.24",
    schemas: [
      {
        name: "public",
        views: [],
        tables: [
          {
            schema: "public",
            name: "leads",
            label: "Leads",
            kind: "table",
            primaryKey: ["id"],
            fields: [
              {
                id: "public.leads.id",
                schema: "public",
                table: "leads",
                column: "id",
                label: "Id",
                dataType: "bigint",
                nullable: false,
                ordinal: 1,
                isPrimaryKey: true,
                isForeignKey: false,
                sensitivity: "identifier",
                displayConfidence: "inferred",
              },
              {
                id: "public.leads.first_name",
                schema: "public",
                table: "leads",
                column: "first_name",
                label: "First Name",
                dataType: "character varying(255)",
                nullable: true,
                ordinal: 2,
                isPrimaryKey: false,
                isForeignKey: false,
                sensitivity: "pii_candidate",
                displayConfidence: "inferred",
              },
              {
                id: "public.leads.last_name",
                schema: "public",
                table: "leads",
                column: "last_name",
                label: "Last Name",
                dataType: "character varying(255)",
                nullable: true,
                ordinal: 3,
                isPrimaryKey: false,
                isForeignKey: false,
                sensitivity: "pii_candidate",
                displayConfidence: "inferred",
              },
              {
                id: "public.leads.created_at",
                schema: "public",
                table: "leads",
                column: "created_at",
                label: "Created At",
                dataType: "timestamp without time zone",
                nullable: true,
                ordinal: 4,
                isPrimaryKey: false,
                isForeignKey: false,
                sensitivity: "none",
                displayConfidence: "inferred",
              },
              {
                id: "public.leads.created_at_timestamp",
                schema: "public",
                table: "leads",
                column: "created_at_timestamp",
                label: "Created At Timestamp",
                dataType: "timestamp without time zone",
                nullable: true,
                ordinal: 5,
                isPrimaryKey: false,
                isForeignKey: false,
                sensitivity: "none",
                displayConfidence: "inferred",
              },
              {
                id: "public.leads.owner_id",
                schema: "public",
                table: "leads",
                column: "owner_id",
                label: "Owner Id",
                dataType: "bigint",
                nullable: true,
                ordinal: 6,
                isPrimaryKey: false,
                isForeignKey: true,
                sensitivity: "identifier",
                displayConfidence: "inferred",
              },
              {
                id: "public.leads.lead_owner_name",
                schema: "public",
                table: "leads",
                column: "lead_owner_name",
                label: "Lead Owner Name",
                dataType: "character varying(255)",
                nullable: true,
                ordinal: 7,
                isPrimaryKey: false,
                isForeignKey: false,
                sensitivity: "pii_candidate",
                displayConfidence: "inferred",
              },
              {
                id: "public.leads.source_id",
                schema: "public",
                table: "leads",
                column: "source_id",
                label: "Source Id",
                dataType: "bigint",
                nullable: true,
                ordinal: 8,
                isPrimaryKey: false,
                isForeignKey: false,
                sensitivity: "identifier",
                displayConfidence: "inferred",
              },
              {
                id: "public.leads.source_name",
                schema: "public",
                table: "leads",
                column: "source_name",
                label: "Source Name",
                dataType: "character varying(255)",
                nullable: true,
                ordinal: 9,
                isPrimaryKey: false,
                isForeignKey: false,
                sensitivity: "none",
                displayConfidence: "inferred",
              },
              {
                id: "public.leads.custom_tenant_score",
                schema: "public",
                table: "leads",
                column: "custom_tenant_score",
                label: "Custom Tenant Score",
                dataType: "numeric(10,2)",
                nullable: true,
                ordinal: 10,
                isPrimaryKey: false,
                isForeignKey: false,
                sensitivity: "none",
                displayConfidence: "inferred",
              },
            ],
            relationships: [
              {
                id: "public.leads.owner_id->public.users.id",
                constraintName: "leads_owner_id_fkey",
                from: { schema: "public", table: "leads", columns: ["owner_id"] },
                to: { schema: "public", table: "users", columns: ["id"] },
                columnPairs: [{ fromColumn: "owner_id", toColumn: "id" }],
                cardinality: "many-to-one",
                autoJoinEligible: true,
              },
            ],
          },
          {
            schema: "public",
            name: "users",
            label: "Users",
            kind: "table",
            primaryKey: ["id"],
            fields: [
              {
                id: "public.users.id",
                schema: "public",
                table: "users",
                column: "id",
                label: "Id",
                dataType: "bigint",
                nullable: false,
                ordinal: 1,
                isPrimaryKey: true,
                isForeignKey: false,
                sensitivity: "identifier",
                displayConfidence: "inferred",
              },
              {
                id: "public.users.first_name",
                schema: "public",
                table: "users",
                column: "first_name",
                label: "First Name",
                dataType: "character varying(255)",
                nullable: true,
                ordinal: 2,
                isPrimaryKey: false,
                isForeignKey: false,
                sensitivity: "pii_candidate",
                displayConfidence: "inferred",
              },
              {
                id: "public.users.last_name",
                schema: "public",
                table: "users",
                column: "last_name",
                label: "Last Name",
                dataType: "character varying(255)",
                nullable: true,
                ordinal: 3,
                isPrimaryKey: false,
                isForeignKey: false,
                sensitivity: "pii_candidate",
                displayConfidence: "inferred",
              },
              {
                id: "public.users.email",
                schema: "public",
                table: "users",
                column: "email",
                label: "Email",
                dataType: "character varying(255)",
                nullable: true,
                ordinal: 4,
                isPrimaryKey: false,
                isForeignKey: false,
                sensitivity: "pii_candidate",
                displayConfidence: "inferred",
              },
            ],
            relationships: [],
          },
          {
            schema: "public",
            name: "deals",
            label: "Deals",
            kind: "table",
            primaryKey: ["id"],
            fields: [
              {
                id: "public.deals.id",
                schema: "public",
                table: "deals",
                column: "id",
                label: "Id",
                dataType: "bigint",
                nullable: false,
                ordinal: 1,
                isPrimaryKey: true,
                isForeignKey: false,
                sensitivity: "identifier",
                displayConfidence: "inferred",
              },
              {
                id: "public.deals.name",
                schema: "public",
                table: "deals",
                column: "name",
                label: "Name",
                dataType: "character varying(255)",
                nullable: true,
                ordinal: 2,
                isPrimaryKey: false,
                isForeignKey: false,
                sensitivity: "none",
                displayConfidence: "inferred",
              },
              {
                id: "public.deals.estimated_value",
                schema: "public",
                table: "deals",
                column: "estimated_value",
                label: "Estimated Value",
                dataType: "numeric",
                nullable: true,
                ordinal: 3,
                isPrimaryKey: false,
                isForeignKey: false,
                sensitivity: "none",
                displayConfidence: "inferred",
              },
            ],
            relationships: [],
          },
          {
            schema: "public",
            name: "leads_deals_conversions",
            label: "Leads Deals Conversions",
            kind: "table",
            primaryKey: ["id"],
            fields: [
              {
                id: "public.leads_deals_conversions.id",
                schema: "public",
                table: "leads_deals_conversions",
                column: "id",
                label: "Id",
                dataType: "bigint",
                nullable: false,
                ordinal: 1,
                isPrimaryKey: true,
                isForeignKey: false,
                sensitivity: "identifier",
                displayConfidence: "inferred",
              },
              {
                id: "public.leads_deals_conversions.lead_id",
                schema: "public",
                table: "leads_deals_conversions",
                column: "lead_id",
                label: "Lead Id",
                dataType: "bigint",
                nullable: true,
                ordinal: 2,
                isPrimaryKey: false,
                isForeignKey: true,
                sensitivity: "identifier",
                displayConfidence: "inferred",
              },
              {
                id: "public.leads_deals_conversions.deal_id",
                schema: "public",
                table: "leads_deals_conversions",
                column: "deal_id",
                label: "Deal Id",
                dataType: "bigint",
                nullable: true,
                ordinal: 3,
                isPrimaryKey: false,
                isForeignKey: true,
                sensitivity: "identifier",
                displayConfidence: "inferred",
              },
            ],
            relationships: [],
          },
          {
            schema: "public",
            name: "call_logs",
            label: "Call Logs",
            kind: "table",
            primaryKey: ["id"],
            fields: [
              {
                id: "public.call_logs.id",
                schema: "public",
                table: "call_logs",
                column: "id",
                label: "Id",
                dataType: "bigint",
                nullable: false,
                ordinal: 1,
                isPrimaryKey: true,
                isForeignKey: false,
                sensitivity: "identifier",
                displayConfidence: "inferred",
              },
            ],
            relationships: [],
          },
          {
            schema: "public",
            name: "call_logs_leads",
            label: "Call Logs Leads",
            kind: "table",
            primaryKey: ["id"],
            fields: [
              {
                id: "public.call_logs_leads.id",
                schema: "public",
                table: "call_logs_leads",
                column: "id",
                label: "Id",
                dataType: "bigint",
                nullable: false,
                ordinal: 1,
                isPrimaryKey: true,
                isForeignKey: false,
                sensitivity: "identifier",
                displayConfidence: "inferred",
              },
              {
                id: "public.call_logs_leads.call_log_id",
                schema: "public",
                table: "call_logs_leads",
                column: "call_log_id",
                label: "Call Log Id",
                dataType: "bigint",
                nullable: true,
                ordinal: 2,
                isPrimaryKey: false,
                isForeignKey: true,
                sensitivity: "identifier",
                displayConfidence: "inferred",
              },
              {
                id: "public.call_logs_leads.lead_id",
                schema: "public",
                table: "call_logs_leads",
                column: "lead_id",
                label: "Lead Id",
                dataType: "bigint",
                nullable: true,
                ordinal: 3,
                isPrimaryKey: false,
                isForeignKey: true,
                sensitivity: "identifier",
                displayConfidence: "inferred",
              },
            ],
            relationships: [],
          },
        ],
      },
    ],
  };

  test("builds verified semantic entities from discovered Kylas tables", () => {
    const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);
    assert.equal(catalog.adapter, "kylas-crm");
    assert.equal(catalog.database, "kylas_crm_prod");

    const leadEntity = catalog.entities.find((e) => e.id === "lead");
    assert.ok(leadEntity);
    assert.equal(leadEntity.displayName, "Lead");
    assert.equal(leadEntity.category, "core");
    assert.equal(leadEntity.confidence, "verified");

    const userEntity = catalog.entities.find((e) => e.id === "user");
    assert.ok(userEntity);
    assert.equal(userEntity.displayName, "User / Owner");

    const dealEntity = catalog.entities.find((e) => e.id === "deal");
    assert.ok(dealEntity);
    assert.equal(dealEntity.displayName, "Deal");
  });

  test("pairs picklist *_id and *_name columns into unified PicklistPair metadata", () => {
    const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);
    const lead = catalog.entities.find((e) => e.id === "lead")!;

    const sourceName = lead.fields.find((f) => f.name === "source_name");
    assert.ok(sourceName);
    assert.equal(sourceName.semanticType, "picklist");
    assert.equal(sourceName.confidence, "verified");
    assert.deepEqual(sourceName.picklistPair, {
      idColumn: "source_id",
      nameColumn: "source_name",
    });

    const sourceId = lead.fields.find((f) => f.name === "source_id");
    assert.ok(sourceId);
    assert.deepEqual(sourceId.picklistPair, {
      idColumn: "source_id",
      nameColumn: "source_name",
    });
  });

  test("flags ambiguous duplicate representations with explicit explanations", () => {
    const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);
    const lead = catalog.entities.find((e) => e.id === "lead")!;

    const ambiguousTimestamp = lead.fields.find((f) => f.name === "created_at_timestamp");
    assert.ok(ambiguousTimestamp);
    assert.equal(ambiguousTimestamp.confidence, "ambiguous");
    assert.ok(ambiguousTimestamp.ambiguityDetails?.includes("created_at_timestamp"));

    const ambiguousOwnerName = lead.fields.find((f) => f.name === "lead_owner_name");
    assert.ok(ambiguousOwnerName);
    assert.equal(ambiguousOwnerName.confidence, "ambiguous");
    assert.ok(ambiguousOwnerName.ambiguityDetails?.includes("owner_id"));
  });

  test("surfaces dynamic custom tenant fields without hardcoding", () => {
    const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);
    const lead = catalog.entities.find((e) => e.id === "lead")!;

    const customScore = lead.fields.find((f) => f.name === "custom_tenant_score");
    assert.ok(customScore);
    assert.equal(customScore.isCustom, true);
    assert.equal(customScore.confidence, "inferred");
    assert.equal(customScore.semanticType, "number");
    assert.equal(customScore.displayName, "Custom Tenant Score");
  });

  test("builds verified direct and multi-hop relationship paths", () => {
    const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);
    const lead = catalog.entities.find((e) => e.id === "lead")!;

    // Direct relationship to user/owner
    const ownerRel = lead.relationships.find((r) => r.id === "lead->user");
    assert.ok(ownerRel);
    assert.equal(ownerRel.toEntityId, "user");
    assert.equal(ownerRel.cardinality, "many-to-one");
    assert.equal(ownerRel.confidence, "verified");

    // Multi-hop conversion relationship to deal
    const dealConversionRel = lead.relationships.find((r) => r.id === "lead->deal_via_conversion");
    assert.ok(dealConversionRel);
    assert.equal(dealConversionRel.toEntityId, "deal");
    assert.equal(dealConversionRel.steps.length, 2);
    assert.deepEqual(dealConversionRel.steps[0], {
      fromTable: "leads",
      fromColumn: "id",
      toTable: "leads_deals_conversions",
      toColumn: "lead_id",
    });
    assert.deepEqual(dealConversionRel.steps[1], {
      fromTable: "leads_deals_conversions",
      fromColumn: "deal_id",
      toTable: "deals",
      toColumn: "id",
    });

    // Multi-hop activity junction
    const callLogsRel = lead.relationships.find((r) => r.id === "lead->call_logs");
    assert.ok(callLogsRel);
    assert.equal(callLogsRel.toEntityId, "call_log");
    assert.equal(callLogsRel.steps.length, 2);
  });

  test("includes the Amura 17-column report as an acceptance template", () => {
    const catalog = KylasSemanticCatalogBuilder.build(fullSampleSchemaCatalog);
    const amuraTemplate = catalog.templates.find((t) => t.id === "template_amura_17_leads");

    assert.ok(amuraTemplate);
    assert.equal(amuraTemplate.fields.length, 17);
    assert.equal(amuraTemplate.primaryEntityId, "lead");

    // Confirm core fields present in the template
    const fieldIds = amuraTemplate.fields.map((f) => f.fieldId);
    assert.ok(fieldIds.includes("lead.id"));
    assert.ok(fieldIds.includes("lead.created_at"));
    assert.ok(fieldIds.includes("lead.first_name"));
    assert.ok(fieldIds.includes("lead.last_name"));
    assert.ok(fieldIds.includes("lead.phone_numbers"));
    assert.ok(fieldIds.includes("lead.emails"));
    assert.ok(fieldIds.includes("lead.source_name"));
    assert.ok(fieldIds.includes("lead.medium_name"));
    assert.ok(fieldIds.includes("user.first_name"));
    assert.ok(fieldIds.includes("deal.name"));
  });
});
