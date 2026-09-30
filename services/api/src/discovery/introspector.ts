import { Client } from "pg";
import type { PostgresConnectionInput } from "../connection.js";
import { classifyPostgresError } from "../postgres.js";

export type RawEntityRecord = {
  table_schema: string;
  table_name: string;
  entity_kind_code: string;
  description: string | null;
};

export type RawColumnRecord = {
  table_schema: string;
  table_name: string;
  column_name: string;
  ordinal_position: number;
  data_type: string;
  is_nullable: boolean;
  column_default: string | null;
  column_comment: string | null;
};

export type RawConstraintRecord = {
  constraint_name: string;
  constraint_type: "p" | "u" | "f";
  source_schema: string;
  source_table: string;
  source_columns: string[];
  target_schema: string | null;
  target_table: string | null;
  target_columns: string[];
};

export type IntrospectionRawData = {
  database: string;
  serverVersion: string;
  schemas: string[];
  entities: RawEntityRecord[];
  columns: RawColumnRecord[];
  constraints: RawConstraintRecord[];
};

export type IntrospectionResult =
  | { ok: true; data: IntrospectionRawData }
  | {
      ok: false;
      code:
        | "CONNECTION_TIMEOUT"
        | "AUTHENTICATION_FAILED"
        | "CONNECTION_REFUSED"
        | "DNS_ERROR"
        | "TLS_ERROR"
        | "CONNECTION_FAILED"
        | "QUERY_TIMEOUT"
        | "INTROSPECTION_FAILED";
      message: string;
    };

const DEFAULT_INTROSPECTION_TIMEOUT_MS = 15_000;

const SCHEMAS_SQL = `
SELECT nspname AS schema_name
FROM pg_namespace
WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast')
  AND nspname NOT LIKE 'pg_temp_%'
  AND nspname NOT LIKE 'pg_toast_temp_%'
ORDER BY nspname;
`;

const ENTITIES_SQL = `
SELECT
  n.nspname AS table_schema,
  c.relname AS table_name,
  c.relkind AS entity_kind_code,
  obj_description(c.oid, 'pg_class') AS description
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'v', 'm', 'p', 'f')
  AND n.nspname = ANY($1::text[])
ORDER BY n.nspname, c.relname;
`;

const COLUMNS_SQL = `
SELECT
  n.nspname AS table_schema,
  c.relname AS table_name,
  a.attname AS column_name,
  a.attnum AS ordinal_position,
  format_type(a.atttypid, a.atttypmod) AS data_type,
  NOT a.attnotnull AS is_nullable,
  pg_get_expr(ad.adbin, ad.adrelid) AS column_default,
  col_description(c.oid, a.attnum) AS column_comment
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a ON a.attrelid = c.oid
LEFT JOIN pg_attrdef ad ON ad.adrelid = c.oid AND ad.adnum = a.attnum
WHERE c.relkind IN ('r', 'v', 'm', 'p', 'f')
  AND n.nspname = ANY($1::text[])
  AND a.attnum > 0
  AND NOT a.attisdropped
ORDER BY n.nspname, c.relname, a.attnum;
`;

const CONSTRAINTS_SQL = `
SELECT
  con.conname AS constraint_name,
  con.contype::text AS constraint_type,
  src_ns.nspname AS source_schema,
  src_tbl.relname AS source_table,
  ARRAY(
    SELECT attname::text FROM pg_attribute
    WHERE attrelid = con.conrelid AND attnum = ANY(con.conkey)
    ORDER BY array_position(con.conkey, attnum)
  ) AS source_columns,
  ref_ns.nspname AS target_schema,
  ref_tbl.relname AS target_table,
  COALESCE(
    ARRAY(
      SELECT attname::text FROM pg_attribute
      WHERE attrelid = con.confrelid AND attnum = ANY(con.confkey)
      ORDER BY array_position(con.confkey, attnum)
    ),
    ARRAY[]::text[]
  ) AS target_columns
FROM pg_constraint con
JOIN pg_class src_tbl ON src_tbl.oid = con.conrelid
JOIN pg_namespace src_ns ON src_ns.oid = src_tbl.relnamespace
LEFT JOIN pg_class ref_tbl ON ref_tbl.oid = con.confrelid
LEFT JOIN pg_namespace ref_ns ON ref_ns.oid = ref_tbl.relnamespace
WHERE con.contype IN ('p', 'u', 'f')
  AND src_ns.nspname = ANY($1::text[])
ORDER BY src_ns.nspname, src_tbl.relname, con.conname;
`;

export async function introspectPostgres(
  connection: PostgresConnectionInput,
  options: {
    includedSchemas?: string[];
    schemaPattern?: string;
    timeoutMs?: number;
  } = {},
): Promise<IntrospectionResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_INTROSPECTION_TIMEOUT_MS;

  const client = new Client({
    host: connection.host,
    port: connection.port,
    database: connection.database,
    user: connection.username,
    password: connection.password,
    ssl: connection.ssl,
    connectionTimeoutMillis: 5_000,
  });

  try {
    await client.connect();
  } catch (error) {
    const classified = classifyPostgresError(error);
    return {
      ok: false,
      code: classified.code,
      message: classified.message,
    };
  }

  try {
    await client.query("BEGIN READ ONLY");
    const safeTimeoutMs = Math.max(1_000, Math.min(Number(timeoutMs) || 15_000, 60_000));
    await client.query("SELECT set_config('statement_timeout', $1::text, true)", [String(safeTimeoutMs)]);

    // Query 1: Database name and server version
    const serverInfoResult = await client.query<{ database: string; server_version: string }>(
      "SELECT current_database() AS database, version() AS server_version",
    );
    const dbInfo = serverInfoResult.rows[0] ?? {
      database: connection.database,
      server_version: "PostgreSQL",
    };

    // Query 2: Available user schemas
    let candidateSchemas: string[];
    if (options.includedSchemas && options.includedSchemas.length > 0) {
      candidateSchemas = options.includedSchemas;
    } else {
      const schemasResult = await client.query<{ schema_name: string }>(SCHEMAS_SQL);
      let schemas = schemasResult.rows.map((row) => row.schema_name);
      if (options.schemaPattern) {
        const regex = new RegExp(options.schemaPattern, "i");
        schemas = schemas.filter((s) => regex.test(s));
      }
      candidateSchemas = schemas;
    }

    if (candidateSchemas.length === 0) {
      await client.query("ROLLBACK");
      return {
        ok: true,
        data: {
          database: dbInfo.database,
          serverVersion: dbInfo.server_version,
          schemas: [],
          entities: [],
          columns: [],
          constraints: [],
        },
      };
    }

    // Query 3: Tables and Views in target schemas
    const entitiesResult = await client.query<RawEntityRecord>(ENTITIES_SQL, [candidateSchemas]);

    // Query 4: Columns for tables and views
    const columnsResult = await client.query<RawColumnRecord>(COLUMNS_SQL, [candidateSchemas]);

    // Query 5: Primary Keys, Unique Constraints, and Foreign Keys
    const constraintsResult = await client.query<RawConstraintRecord>(CONSTRAINTS_SQL, [candidateSchemas]);

    await client.query("ROLLBACK");

    return {
      ok: true,
      data: {
        database: dbInfo.database,
        serverVersion: dbInfo.server_version,
        schemas: candidateSchemas,
        entities: entitiesResult.rows,
        columns: columnsResult.rows,
        constraints: constraintsResult.rows,
      },
    };
  } catch (error: unknown) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Ignore rollback failure during error teardown
    }

    const value = error as { code?: string; message?: string };
    if (value.code === "57014") {
      return {
        ok: false,
        code: "QUERY_TIMEOUT",
        message: "PostgreSQL metadata query exceeded the allowed timeout.",
      };
    }

    return {
      ok: false,
      code: "INTROSPECTION_FAILED",
      message: value.message ?? "PostgreSQL metadata introspection failed.",
    };
  } finally {
    try {
      await client.end();
    } catch {
      // Ignore cleanup error
    }
  }
}
