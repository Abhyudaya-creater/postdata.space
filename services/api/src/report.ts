import { Client, type FieldDef } from "pg";
import { validateReadOnlySql } from "../../../packages/sql-safety/src/policy.js";
import type { PostgresConnectionInput } from "./connection.js";

const DEFAULT_QUERY_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_ROWS = 1_000;
const HARD_MAX_ROWS = 10_000;

export type QueryReportInput = {
  connection: PostgresConnectionInput;
  sql: string;
  maxRows?: number;
  timeoutMs?: number;
};

export type QueryReportResponse = {
  columns: Array<{ name: string; type: string }>;
  rows: unknown[][];
  truncated: boolean;
};

export type QueryReportResult =
  | { ok: true; result: QueryReportResponse }
  | { ok: false; code: "INVALID_SQL" | "QUERY_TIMEOUT" | "QUERY_FAILED"; message: string };

function normalizeMaxRows(value: number | undefined): number {
  if (value === undefined) return DEFAULT_MAX_ROWS;
  if (!Number.isInteger(value) || value < 1) throw new Error("maxRows must be a positive integer.");
  return Math.min(value, HARD_MAX_ROWS);
}

function normalizeTimeout(value: number | undefined): number {
  if (value === undefined) return DEFAULT_QUERY_TIMEOUT_MS;
  if (!Number.isInteger(value) || value < 100 || value > 60_000) {
    throw new Error("timeoutMs must be an integer between 100 and 60000.");
  }
  return value;
}

function postgresTypeName(field: FieldDef): string {
  return field.dataTypeID ? String(field.dataTypeID) : "unknown";
}

function classifyQueryError(error: unknown): QueryReportResult {
  const value = error as { code?: string };
  if (value.code === "57014") {
    return { ok: false, code: "QUERY_TIMEOUT", message: "The PostgreSQL query exceeded the allowed execution time." };
  }
  return { ok: false, code: "QUERY_FAILED", message: "PostgreSQL query execution failed." };
}

export async function executeReadOnlyReport(input: QueryReportInput): Promise<QueryReportResult> {
  const validation = validateReadOnlySql(input.sql);
  if (!validation.allowed) {
    return { ok: false, code: "INVALID_SQL", message: validation.reason };
  }

  let maxRows: number;
  let timeoutMs: number;
  try {
    maxRows = normalizeMaxRows(input.maxRows);
    timeoutMs = normalizeTimeout(input.timeoutMs);
  } catch (error) {
    return { ok: false, code: "INVALID_SQL", message: error instanceof Error ? error.message : "Invalid query options." };
  }

  const client = new Client({
    host: input.connection.host,
    port: input.connection.port,
    database: input.connection.database,
    user: input.connection.username,
    password: input.connection.password,
    ssl: input.connection.ssl,
    connectionTimeoutMillis: 5_000,
  });

  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    const safeTimeoutMs = Math.max(1_000, Math.min(Number(timeoutMs) || 15_000, 60_000));
    await client.query("SELECT set_config('statement_timeout', $1::text, true)", [String(safeTimeoutMs)]);

    const boundedSql = `SELECT * FROM (${validation.normalizedSql}) AS postdata_report LIMIT ${maxRows + 1}`;
    const result = await client.query({ text: boundedSql, rowMode: "array" });
    const truncated = result.rows.length > maxRows;

    await client.query("ROLLBACK");

    return {
      ok: true,
      result: {
        columns: result.fields.map((field) => ({ name: field.name, type: postgresTypeName(field) })),
        rows: truncated ? result.rows.slice(0, maxRows) : result.rows,
        truncated,
      },
    };
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    return classifyQueryError(error);
  } finally {
    try { await client.end(); } catch {}
  }
}
