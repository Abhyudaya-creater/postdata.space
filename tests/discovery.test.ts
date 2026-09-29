import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  buildSchemaCatalog,
  humanizeIdentifier,
  inferSensitivity,
  mapEntityKind,
} from "../services/api/src/discovery/discovery-service.js";
import {
  areColumnSetsEqual,
  determineCardinality,
} from "../services/api/src/discovery/cardinality.js";
import type { IntrospectionRawData } from "../services/api/src/discovery/introspector.js";

describe("cardinality determination", () => {
  test("areColumnSetsEqual compares arrays regardless of order", () => {
    assert.equal(areColumnSetsEqual(["a", "b"], ["b", "a"]), true);
    assert.equal(areColumnSetsEqual(["id"], ["id"]), true);
    assert.equal(areColumnSetsEqual(["a", "b"], ["a", "c"]), false);
    assert.equal(areColumnSetsEqual(["a"], ["a", "b"]), false);
  });

  test("determines one-to-one when FK matches source primary key", () => {
    const cardinality = determineCardinality(["id"], ["id"], []);
    assert.equal(cardinality, "one-to-one");
  });

  test("determines one-to-one when FK matches a source unique constraint", () => {
    const cardinality = determineCardinality(["profile_id"], ["id"], [["profile_id"]]);
    assert.equal(cardinality, "one-to-one");
  });

  test("determines one-to-one for composite unique constraint", () => {
    const cardinality = determineCardinality(
      ["tenant_id", "user_code"],
      ["id"],
      [["tenant_id", "user_code"]],
    );
    assert.equal(cardinality, "one-to-one");
  });

  test("determines many-to-one when FK is not uniquely constrained in source", () => {
    const cardinality = determineCardinality(["company_id"], ["id"], [["email"]]);
    assert.equal(cardinality, "many-to-one");
  });

  test("returns unknown when foreign key columns are empty", () => {
    const cardinality = determineCardinality([], ["id"], []);
    assert.equal(cardinality, "unknown");
  });
});

describe("heuristics and helpers", () => {
  test("humanizes snake_case, camelCase, and dashed identifiers", () => {
    assert.equal(humanizeIdentifier("first_name"), "First Name");
    assert.equal(humanizeIdentifier("pipeline_stage"), "Pipeline Stage");
    assert.equal(humanizeIdentifier("callLogs"), "Call Logs");
    assert.equal(humanizeIdentifier("lead-sources"), "Lead Sources");
    assert.equal(humanizeIdentifier(""), "");
  });

  test("infers sensitivity accurately", () => {
    assert.equal(inferSensitivity("password_hash", false, false), "credential");
    assert.equal(inferSensitivity("api_token", false, false), "credential");
    assert.equal(inferSensitivity("secret_key", false, false), "credential");

    assert.equal(inferSensitivity("id", true, false), "identifier");
    assert.equal(inferSensitivity("owner_id", false, true), "identifier");
    assert.equal(inferSensitivity("deal_id", false, false), "identifier");

    assert.equal(inferSensitivity("email", false, false), "pii_candidate");
    assert.equal(inferSensitivity("phone_numbers", false, false), "pii_candidate");
    assert.equal(inferSensitivity("first_name", false, false), "pii_candidate");
    assert.equal(inferSensitivity("zipcode", false, false), "pii_candidate");

    assert.equal(inferSensitivity("status", false, false), "none");
    assert.equal(inferSensitivity("score", false, false), "none");
    assert.equal(inferSensitivity("custom_revenue", false, false), "none");
  });

  test("maps PostgreSQL relkind to EntityKind", () => {
    assert.equal(mapEntityKind("r"), "table");
    assert.equal(mapEntityKind("p"), "table");
    assert.equal(mapEntityKind("v"), "view");
    assert.equal(mapEntityKind("m"), "materialized_view");
    assert.equal(mapEntityKind("f"), "foreign_table");
  });
});

describe("buildSchemaCatalog", () => {
  const sampleData: IntrospectionRawData = {
    database: "kylas_crm_prod",
    serverVersion: "PostgreSQL 14.24 on x86_64",
    schemas: ["public", "analytics"],
    entities: [
      {
        table_schema: "public",
        table_name: "leads",
        entity_kind_code: "r",
        description: "Core Kylas CRM leads table",
      },
      {
        table_schema: "public",
        table_name: "users",
        entity_kind_code: "r",
        description: null,
      },
      {
        table_schema: "public",
        table_name: "active_leads_view",
        entity_kind_code: "v",
        description: null,
      },
      {
        table_schema: "analytics",
        table_name: "daily_conversions",
        entity_kind_code: "m",
        description: "Materialized rollup of conversions",
      },
    ],
    columns: [
      // public.leads columns
      {
        table_schema: "public",
        table_name: "leads",
        column_name: "id",
        ordinal_position: 1,
        data_type: "bigint",
        is_nullable: false,
        column_default: "nextval('leads_id_seq'::regclass)",
        column_comment: "Primary lead identifier",
      },
      {
        table_schema: "public",
        table_name: "leads",
        column_name: "first_name",
        ordinal_position: 2,
        data_type: "character varying(255)",
        is_nullable: true,
        column_default: null,
        column_comment: null,
      },
      {
        table_schema: "public",
        table_name: "leads",
        column_name: "owner_id",
        ordinal_position: 3,
        data_type: "bigint",
        is_nullable: true,
        column_default: null,
        column_comment: null,
      },
      {
        table_schema: "public",
        table_name: "leads",
        column_name: "custom_field_cf_score",
        ordinal_position: 4,
        data_type: "numeric(10,2)",
        is_nullable: true,
        column_default: "0.00",
        column_comment: "Dynamic tenant custom field",
      },
      // public.users columns
      {
        table_schema: "public",
        table_name: "users",
        column_name: "id",
        ordinal_position: 1,
        data_type: "bigint",
        is_nullable: false,
        column_default: null,
        column_comment: null,
      },
      {
        table_schema: "public",
        table_name: "users",
        column_name: "email",
        ordinal_position: 2,
        data_type: "character varying(255)",
        is_nullable: false,
        column_default: null,
        column_comment: null,
      },
      // public.active_leads_view columns
      {
        table_schema: "public",
        table_name: "active_leads_view",
        column_name: "lead_id",
        ordinal_position: 1,
        data_type: "bigint",
        is_nullable: false,
        column_default: null,
        column_comment: null,
      },
      // analytics.daily_conversions columns
      {
        table_schema: "analytics",
        table_name: "daily_conversions",
        column_name: "date",
        ordinal_position: 1,
        data_type: "date",
        is_nullable: false,
        column_default: null,
        column_comment: null,
      },
      {
        table_schema: "analytics",
        table_name: "daily_conversions",
        column_name: "count",
        ordinal_position: 2,
        data_type: "integer",
        is_nullable: false,
        column_default: null,
        column_comment: null,
      },
    ],
    constraints: [
      {
        constraint_name: "leads_pkey",
        constraint_type: "p",
        source_schema: "public",
        source_table: "leads",
        source_columns: ["id"],
        target_schema: null,
        target_table: null,
        target_columns: [],
      },
      {
        constraint_name: "users_pkey",
        constraint_type: "p",
        source_schema: "public",
        source_table: "users",
        source_columns: ["id"],
        target_schema: null,
        target_table: null,
        target_columns: [],
      },
      {
        constraint_name: "users_email_key",
        constraint_type: "u",
        source_schema: "public",
        source_table: "users",
        source_columns: ["email"],
        target_schema: null,
        target_table: null,
        target_columns: [],
      },
      {
        constraint_name: "leads_owner_id_fkey",
        constraint_type: "f",
        source_schema: "public",
        source_table: "leads",
        source_columns: ["owner_id"],
        target_schema: "public",
        target_table: "users",
        target_columns: ["id"],
      },
    ],
  };

  test("produces normalized SchemaCatalog with version and metadata", () => {
    const catalog = buildSchemaCatalog(sampleData);

    assert.equal(catalog.connectorType, "postgresql");
    assert.equal(catalog.schemaVersion, "1.0.0");
    assert.equal(catalog.database, "kylas_crm_prod");
    assert.equal(catalog.serverVersion, "PostgreSQL 14.24 on x86_64");
    assert.ok(catalog.discoveredAt);
    assert.equal(catalog.schemas.length, 2);
  });

  test("separates tables and views correctly across schemas", () => {
    const catalog = buildSchemaCatalog(sampleData);

    const publicSchema = catalog.schemas.find((s) => s.name === "public");
    assert.ok(publicSchema);
    assert.equal(publicSchema.tables.length, 2); // leads, users
    assert.equal(publicSchema.views.length, 1); // active_leads_view

    const analyticsSchema = catalog.schemas.find((s) => s.name === "analytics");
    assert.ok(analyticsSchema);
    assert.equal(analyticsSchema.tables.length, 0);
    assert.equal(analyticsSchema.views.length, 1); // daily_conversions (materialized_view)
    assert.equal(analyticsSchema.views[0]?.kind, "materialized_view");
  });

  test("discovers custom and dynamic columns with correct types and nullability", () => {
    const catalog = buildSchemaCatalog(sampleData);
    const leadsTable = catalog.schemas
      .find((s) => s.name === "public")
      ?.tables.find((t) => t.name === "leads");

    assert.ok(leadsTable);
    assert.equal(leadsTable.fields.length, 4);

    const customField = leadsTable.fields.find((f) => f.column === "custom_field_cf_score");
    assert.ok(customField);
    assert.equal(customField.dataType, "numeric(10,2)");
    assert.equal(customField.nullable, true);
    assert.equal(customField.defaultValue, "0.00");
    assert.equal(customField.comment, "Dynamic tenant custom field");
    assert.equal(customField.displayConfidence, "inferred");
    assert.equal(customField.label, "Custom Field Cf Score");
  });

  test("detects primary keys and foreign keys accurately", () => {
    const catalog = buildSchemaCatalog(sampleData);
    const leadsTable = catalog.schemas
      .find((s) => s.name === "public")
      ?.tables.find((t) => t.name === "leads");

    assert.ok(leadsTable);
    assert.deepEqual(leadsTable.primaryKey, ["id"]);

    const idField = leadsTable.fields.find((f) => f.column === "id");
    assert.ok(idField);
    assert.equal(idField.isPrimaryKey, true);
    assert.equal(idField.isForeignKey, false);

    const ownerField = leadsTable.fields.find((f) => f.column === "owner_id");
    assert.ok(ownerField);
    assert.equal(ownerField.isPrimaryKey, false);
    assert.equal(ownerField.isForeignKey, true);
  });

  test("constructs relationships with correct cardinality and auto-join eligibility", () => {
    const catalog = buildSchemaCatalog(sampleData);
    const leadsTable = catalog.schemas
      .find((s) => s.name === "public")
      ?.tables.find((t) => t.name === "leads");

    assert.ok(leadsTable);
    assert.equal(leadsTable.relationships.length, 1);

    const rel = leadsTable.relationships[0]!;
    assert.equal(rel.constraintName, "leads_owner_id_fkey");
    assert.equal(rel.from.table, "leads");
    assert.deepEqual(rel.from.columns, ["owner_id"]);
    assert.equal(rel.to.table, "users");
    assert.deepEqual(rel.to.columns, ["id"]);
    assert.deepEqual(rel.columnPairs, [{ fromColumn: "owner_id", toColumn: "id" }]);
    assert.equal(rel.cardinality, "many-to-one");
    assert.equal(rel.autoJoinEligible, true);
  });

  test("handles empty schemas and empty metadata without errors", () => {
    const emptyData: IntrospectionRawData = {
      database: "empty_db",
      serverVersion: "PostgreSQL 15.0",
      schemas: ["empty_schema"],
      entities: [],
      columns: [],
      constraints: [],
    };

    const catalog = buildSchemaCatalog(emptyData);
    assert.equal(catalog.schemas.length, 1);
    assert.equal(catalog.schemas[0]?.name, "empty_schema");
    assert.deepEqual(catalog.schemas[0]?.tables, []);
    assert.deepEqual(catalog.schemas[0]?.views, []);
  });

  test("ensures passwords and secrets never leak in the catalog structure", () => {
    const catalog = buildSchemaCatalog(sampleData);
    const serialized = JSON.stringify(catalog);
    assert.equal(serialized.includes("password"), false);
    assert.equal(serialized.includes("secret"), false);
  });

  test("maintains deterministic sorting of schemas, tables, and views", () => {
    const unsortedData: IntrospectionRawData = {
      database: "test_db",
      serverVersion: "14",
      schemas: ["zebra", "alpha"],
      entities: [
        { table_schema: "alpha", table_name: "zoo", entity_kind_code: "r", description: null },
        { table_schema: "alpha", table_name: "apple", entity_kind_code: "r", description: null },
        { table_schema: "alpha", table_name: "view_b", entity_kind_code: "v", description: null },
        { table_schema: "alpha", table_name: "view_a", entity_kind_code: "v", description: null },
      ],
      columns: [],
      constraints: [],
    };

    const catalog = buildSchemaCatalog(unsortedData);
    assert.deepEqual(
      catalog.schemas.map((s) => s.name),
      ["alpha", "zebra"],
    );

    const alpha = catalog.schemas.find((s) => s.name === "alpha")!;
    assert.deepEqual(
      alpha.tables.map((t) => t.name),
      ["apple", "zoo"],
    );
    assert.deepEqual(
      alpha.views.map((v) => v.name),
      ["view_a", "view_b"],
    );
  });

  test("handles composite primary keys and multi-column foreign keys", () => {
    const compositeData: IntrospectionRawData = {
      database: "multi_tenant_crm",
      serverVersion: "14",
      schemas: ["public"],
      entities: [
        {
          table_schema: "public",
          table_name: "tenant_deals",
          entity_kind_code: "r",
          description: null,
        },
        {
          table_schema: "public",
          table_name: "tenant_stages",
          entity_kind_code: "r",
          description: null,
        },
      ],
      columns: [
        {
          table_schema: "public",
          table_name: "tenant_deals",
          column_name: "tenant_id",
          ordinal_position: 1,
          data_type: "bigint",
          is_nullable: false,
          column_default: null,
          column_comment: null,
        },
        {
          table_schema: "public",
          table_name: "tenant_deals",
          column_name: "deal_id",
          ordinal_position: 2,
          data_type: "bigint",
          is_nullable: false,
          column_default: null,
          column_comment: null,
        },
        {
          table_schema: "public",
          table_name: "tenant_deals",
          column_name: "stage_id",
          ordinal_position: 3,
          data_type: "bigint",
          is_nullable: true,
          column_default: null,
          column_comment: null,
        },
        {
          table_schema: "public",
          table_name: "tenant_stages",
          column_name: "tenant_id",
          ordinal_position: 1,
          data_type: "bigint",
          is_nullable: false,
          column_default: null,
          column_comment: null,
        },
        {
          table_schema: "public",
          table_name: "tenant_stages",
          column_name: "stage_id",
          ordinal_position: 2,
          data_type: "bigint",
          is_nullable: false,
          column_default: null,
          column_comment: null,
        },
      ],
      constraints: [
        {
          constraint_name: "tenant_deals_pkey",
          constraint_type: "p",
          source_schema: "public",
          source_table: "tenant_deals",
          source_columns: ["tenant_id", "deal_id"],
          target_schema: null,
          target_table: null,
          target_columns: [],
        },
        {
          constraint_name: "tenant_stages_pkey",
          constraint_type: "p",
          source_schema: "public",
          source_table: "tenant_stages",
          source_columns: ["tenant_id", "stage_id"],
          target_schema: null,
          target_table: null,
          target_columns: [],
        },
        {
          constraint_name: "tenant_deals_stage_fkey",
          constraint_type: "f",
          source_schema: "public",
          source_table: "tenant_deals",
          source_columns: ["tenant_id", "stage_id"],
          target_schema: "public",
          target_table: "tenant_stages",
          target_columns: ["tenant_id", "stage_id"],
        },
      ],
    };

    const catalog = buildSchemaCatalog(compositeData);
    const dealsTable = catalog.schemas[0]?.tables.find((t) => t.name === "tenant_deals")!;

    // Assert composite primary key
    assert.deepEqual(dealsTable.primaryKey, ["tenant_id", "deal_id"]);

    // Assert composite foreign key relationship
    assert.equal(dealsTable.relationships.length, 1);
    const rel = dealsTable.relationships[0]!;
    assert.deepEqual(rel.from.columns, ["tenant_id", "stage_id"]);
    assert.deepEqual(rel.to.columns, ["tenant_id", "stage_id"]);
    assert.deepEqual(rel.columnPairs, [
      { fromColumn: "tenant_id", toColumn: "tenant_id" },
      { fromColumn: "stage_id", toColumn: "stage_id" },
    ]);
    assert.equal(rel.cardinality, "many-to-one");
    assert.equal(rel.autoJoinEligible, true);
  });
});
