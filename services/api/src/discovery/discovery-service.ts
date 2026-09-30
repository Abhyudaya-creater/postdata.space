import type {
  CatalogDiscoveryOptions,
  EntityInfo,
  EntityKind,
  FieldInfo,
  FieldSensitivity,
  RelationshipInfo,
  SchemaCatalog,
  SchemaInfo,
} from "../../../../packages/shared/src/discovery.js";
import type { ConnectionMetadataStore } from "../connection-store.js";
import type { SecretStore } from "../secret-store.js";
import type { PostgresConnectionInput } from "../connection.js";
import { resolveStoredConnection } from "../connection-service.js";
import {
  introspectPostgres,
  type IntrospectionRawData,
  type RawColumnRecord,
  type RawConstraintRecord,
  type RawEntityRecord,
} from "./introspector.js";
import { determineCardinality } from "./cardinality.js";

export type DiscoverCatalogResult =
  | { ok: true; catalog: SchemaCatalog }
  | {
      ok: false;
      status: 400 | 404 | 503;
      error: string;
      message: string;
    };

/**
 * Humanizes database identifiers into readable labels with low confidence.
 * e.g. "first_name" -> "First Name", "call_logs" -> "Call Logs"
 */
export function humanizeIdentifier(identifier: string): string {
  if (!identifier) return "";
  return identifier
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim();
}

/**
 * Infers field sensitivity heuristically from column name and key status.
 */
export function inferSensitivity(
  columnName: string,
  isPrimaryKey: boolean,
  isForeignKey: boolean,
): FieldSensitivity {
  const lower = columnName.toLowerCase();

  // Passwords, tokens, credentials
  if (
    /password|passwd|secret|token|auth_key|api_key|access_key|private_key|salt|hash|credential/i.test(
      lower,
    )
  ) {
    return "credential";
  }

  // Key identifiers
  if (isPrimaryKey || isForeignKey || lower.endsWith("_id") || lower === "id") {
    return "identifier";
  }

  // PII candidates
  if (
    /email|phone|mobile|telephone|address|zipcode|postal|ssn|social_security|national_id|date_of_birth|dob|birth_date|gender|salutation|first_name|last_name|full_name|\bname\b/i.test(
      lower,
    )
  ) {
    return "pii_candidate";
  }

  return "none";
}

/**
 * Maps PostgreSQL relkind code to EntityKind.
 */
export function mapEntityKind(code: string): EntityKind {
  switch (code) {
    case "r":
    case "p":
      return "table";
    case "v":
      return "view";
    case "m":
      return "materialized_view";
    case "f":
      return "foreign_table";
    default:
      return "table";
  }
}

/**
 * Pure transformation that normalizes raw PostgreSQL introspection records into a SchemaCatalog.
 * Deterministic: schemas, tables, views, fields, and relationships are sorted consistently.
 */
export function buildSchemaCatalog(rawData: IntrospectionRawData): SchemaCatalog {
  const entityKey = (schema: string, name: string) => `${schema}.${name}`;

  // Group columns by entity
  const columnsByEntity = new Map<string, RawColumnRecord[]>();
  for (const col of rawData.columns) {
    const key = entityKey(col.table_schema, col.table_name);
    const existing = columnsByEntity.get(key);
    if (existing) {
      existing.push(col);
    } else {
      columnsByEntity.set(key, [col]);
    }
  }

  // Group constraints by source entity
  const pkByEntity = new Map<string, string[]>();
  const uniqueKeysByEntity = new Map<string, string[][]>();
  const fksByEntity = new Map<string, RawConstraintRecord[]>();

  function normalizeStringArray(val: unknown): string[] {
    if (Array.isArray(val)) return val.map(String);
    if (typeof val === "string") {
      const cleaned = val.replace(/^\{|\}$/g, "").trim();
      return cleaned ? cleaned.split(",").map((s) => s.trim().replace(/^"|"$/g, "")) : [];
    }
    return [];
  }

  for (const con of rawData.constraints) {
    con.source_columns = normalizeStringArray(con.source_columns);
    con.target_columns = normalizeStringArray(con.target_columns);
    const key = entityKey(con.source_schema, con.source_table);

    if (con.constraint_type === "p") {
      pkByEntity.set(key, con.source_columns);
    } else if (con.constraint_type === "u") {
      const existing = uniqueKeysByEntity.get(key) ?? [];
      existing.push(con.source_columns);
      uniqueKeysByEntity.set(key, existing);
    } else if (con.constraint_type === "f") {
      const existing = fksByEntity.get(key) ?? [];
      existing.push(con);
      fksByEntity.set(key, existing);
    }
  }

  // Set of foreign key columns for fast lookup
  const fkColumnsByEntity = new Map<string, Set<string>>();
  for (const con of rawData.constraints) {
    if (con.constraint_type === "f") {
      const key = entityKey(con.source_schema, con.source_table);
      let set = fkColumnsByEntity.get(key);
      if (!set) {
        set = new Set();
        fkColumnsByEntity.set(key, set);
      }
      for (const col of con.source_columns) {
        set.add(col);
      }
    }
  }

  // Build entity models
  const entitiesBySchema = new Map<string, { tables: EntityInfo[]; views: EntityInfo[] }>();

  for (const rawEntity of rawData.entities) {
    const sName = rawEntity.table_schema;
    if (!entitiesBySchema.has(sName)) {
      entitiesBySchema.set(sName, { tables: [], views: [] });
    }

    const key = entityKey(rawEntity.table_schema, rawEntity.table_name);
    const entityCols = columnsByEntity.get(key) ?? [];
    const primaryKey = pkByEntity.get(key) ?? [];
    const uniqueKeys = uniqueKeysByEntity.get(key) ?? [];
    const rawFks = fksByEntity.get(key) ?? [];
    const fkCols = fkColumnsByEntity.get(key) ?? new Set();

    // Build fields
    const fields: FieldInfo[] = entityCols
      .sort((a, b) => a.ordinal_position - b.ordinal_position)
      .map((col) => {
        const isPk = primaryKey.includes(col.column_name);
        const isFk = fkCols.has(col.column_name);
        const sensitivity = inferSensitivity(col.column_name, isPk, isFk);

        const field: FieldInfo = {
          id: `${col.table_schema}.${col.table_name}.${col.column_name}`,
          schema: col.table_schema,
          table: col.table_name,
          column: col.column_name,
          label: humanizeIdentifier(col.column_name),
          dataType: col.data_type,
          nullable: col.is_nullable,
          ordinal: col.ordinal_position,
          isPrimaryKey: isPk,
          isForeignKey: isFk,
          sensitivity,
          displayConfidence: "inferred",
        };

        if (col.column_default !== null) {
          field.defaultValue = col.column_default;
        }
        if (col.column_comment !== null) {
          field.comment = col.column_comment;
        }

        return field;
      });

    // Build relationships
    const relationships: RelationshipInfo[] = rawFks.map((fk) => {
      const targetSchema = fk.target_schema ?? rawEntity.table_schema;
      const targetTable = fk.target_table ?? "";
      const targetColumns = fk.target_columns ?? [];

      const cardinality = determineCardinality(fk.source_columns, primaryKey, uniqueKeys);

      const columnPairs = fk.source_columns.map((fromCol, index) => ({
        fromColumn: fromCol,
        toColumn: targetColumns[index] ?? "",
      }));

      const autoJoinEligible =
        fk.source_columns.length > 0 &&
        fk.source_columns.length === targetColumns.length &&
        targetTable.length > 0;

      const relId = `${fk.source_schema}.${fk.source_table}.${fk.source_columns.join("+")}->${targetSchema}.${targetTable}.${targetColumns.join("+")}`;

      return {
        id: relId,
        constraintName: fk.constraint_name,
        from: {
          schema: fk.source_schema,
          table: fk.source_table,
          columns: fk.source_columns,
        },
        to: {
          schema: targetSchema,
          table: targetTable,
          columns: targetColumns,
        },
        columnPairs,
        cardinality,
        autoJoinEligible,
      };
    });

    const kind = mapEntityKind(rawEntity.entity_kind_code);

    const entity: EntityInfo = {
      schema: rawEntity.table_schema,
      name: rawEntity.table_name,
      label: humanizeIdentifier(rawEntity.table_name),
      kind,
      primaryKey,
      fields,
      relationships,
    };

    if (rawEntity.description !== null) {
      entity.comment = rawEntity.description;
    }

    const schemaGroup = entitiesBySchema.get(sName)!;
    if (kind === "view" || kind === "materialized_view") {
      schemaGroup.views.push(entity);
    } else {
      schemaGroup.tables.push(entity);
    }
  }

  // Construct schemas array
  const schemas: SchemaInfo[] = [];
  const allSchemaNames = Array.from(
    new Set([...rawData.schemas, ...Array.from(entitiesBySchema.keys())]),
  ).sort();

  for (const sName of allSchemaNames) {
    const group = entitiesBySchema.get(sName) ?? { tables: [], views: [] };
    schemas.push({
      name: sName,
      tables: group.tables.sort((a, b) => a.name.localeCompare(b.name)),
      views: group.views.sort((a, b) => a.name.localeCompare(b.name)),
    });
  }

  return {
    connectorType: "postgresql",
    schemaVersion: "1.0.0",
    discoveredAt: new Date().toISOString(),
    database: rawData.database,
    serverVersion: rawData.serverVersion,
    schemas,
  };
}

/**
 * Discovers the catalog using raw connection credentials.
 */
export async function discoverCatalogFromConnection(
  connection: PostgresConnectionInput,
  options: CatalogDiscoveryOptions = {},
): Promise<DiscoverCatalogResult> {
  const introspection = await introspectPostgres(connection, {
    ...(options.includedSchemas ? { includedSchemas: options.includedSchemas } : {}),
    ...(options.schemaPattern ? { schemaPattern: options.schemaPattern } : {}),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });

  if (!introspection.ok) {
    const status = introspection.code === "QUERY_TIMEOUT" ? 503 : 503;
    return {
      ok: false,
      status,
      error: introspection.code,
      message: introspection.message,
    };
  }

  const catalog = buildSchemaCatalog(introspection.data);
  return { ok: true, catalog };
}

/**
 * Resolves a stored connection by ID and discovers its PostgreSQL schema catalog.
 */
export async function discoverCatalog(
  connectionId: string,
  ownerSubject: string,
  metadataStore: ConnectionMetadataStore,
  secretStore: SecretStore,
  options: CatalogDiscoveryOptions = {},
): Promise<DiscoverCatalogResult> {
  if (!connectionId || !connectionId.trim()) {
    return {
      ok: false,
      status: 400,
      error: "VALIDATION_ERROR",
      message: "connectionId is required.",
    };
  }

  const connection = await resolveStoredConnection(
    connectionId,
    ownerSubject,
    metadataStore,
    secretStore,
  );

  if (!connection) {
    return {
      ok: false,
      status: 404,
      error: "CONNECTION_NOT_FOUND",
      message: "Connection was not found.",
    };
  }

  return discoverCatalogFromConnection(connection, options);
}
