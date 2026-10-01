import { Client } from "pg";
import type { ConnectionMetadataStore } from "../connection-store.js";
import type { SecretStore } from "../secret-store.js";
import { resolveStoredConnection } from "../connection-service.js";
import { discoverSemanticCatalog } from "../semantic/semantic-service.js";
import type {
  QueryPlan,
  ReportDefinition,
  ReportExecutionColumn,
  ReportExecutionResult,
  ReportPreviewColumn,
  ReportPreviewResult,
} from "../../../../packages/shared/src/reporting.js";
import { ReportValidator } from "./report-validator.js";
import { QueryPlanner } from "./query-planner.js";
import { SqlRenderer } from "./sql-renderer.js";

const DEFAULT_TIMEOUT_MS = 15_000;

export type ExecuteReportPreviewResult =
  | { ok: true; status: 200; result: ReportPreviewResult }
  | {
      ok: false;
      status: number;
      error: string;
      message: string;
      details?: unknown;
    };

export type ExecuteReportExecutionResult =
  | { ok: true; status: 200; result: ReportExecutionResult }
  | {
      ok: false;
      status: number;
      error: string;
      message: string;
      details?: unknown;
    };

type QueryExecutionPayload = {
  plan: QueryPlan;
  renderedSql: string;
  finalRows: unknown[][];
  isTruncated: boolean;
  executionTimeMs: number;
};

type RunReportInternalResult =
  | { ok: true; payload: QueryExecutionPayload }
  | {
      ok: false;
      status: number;
      error: string;
      message: string;
      details?: unknown;
    };

/**
 * Shared internal execution engine that resolves connection and catalog,
 * validates the declarative ReportDefinition, builds the QueryPlan, renders
 * parameterized safe SQL, and executes against PostgreSQL inside a read-only transaction.
 */
async function runReportQueryInternal(
  connectionId: string,
  userSubject: string,
  definition: ReportDefinition,
  mStore: ConnectionMetadataStore,
  sStore: SecretStore,
  timeoutMs: number,
): Promise<RunReportInternalResult> {
  const startTime = Date.now();

  // 1. Resolve stored connection with user ownership isolation
  const connection = await resolveStoredConnection(connectionId, userSubject, mStore, sStore);
  if (!connection) {
    return {
      ok: false,
      status: 404,
      error: "CONNECTION_NOT_FOUND",
      message: "Connection was not found.",
    };
  }

  // 2. Discover semantic catalog for the connection
  const catResult = await discoverSemanticCatalog(connectionId, userSubject, mStore, sStore);
  if (!catResult.ok) {
    return {
      ok: false,
      status: catResult.status,
      error: catResult.error,
      message: catResult.message,
    };
  }

  // 3. Validate report definition against semantic catalog
  const validation = ReportValidator.validate(definition, catResult.catalog);
  if (!validation.valid) {
    const errorDetails = validation.errors.map((e) => e.message).join("; ");
    return {
      ok: false,
      status: 400,
      error: "VALIDATION_ERROR",
      message: `Report definition failed validation against semantic catalog: ${errorDetails}`,
      details: validation.errors,
    };
  }

  // 4. Plan the query (deterministic aliases, join de-duplication, parameterized filters)
  const plan = QueryPlanner.plan(validation.resolved);

  // 5. Render SQL with read-only safety validation
  let renderedSql: string;
  try {
    renderedSql = SqlRenderer.render(plan, true);
  } catch (error: unknown) {
    return {
      ok: false,
      status: 400,
      error: "SQL_GENERATION_FAILED",
      message: error instanceof Error ? error.message : "Failed to generate safe SQL from plan.",
    };
  }

  // 6. Execute against PostgreSQL database within a read-only transaction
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
    await client.query("BEGIN READ ONLY");
    const safeTimeoutMs = Math.max(1_000, Math.min(Number(timeoutMs) || DEFAULT_TIMEOUT_MS, 60_000));
    await client.query("SELECT set_config('statement_timeout', $1::text, true)", [String(safeTimeoutMs)]);

    const queryResult = await client.query({
      text: renderedSql,
      values: plan.parameters,
      rowMode: "array",
    });

    const isTruncated = queryResult.rows.length > plan.limit;
    const finalRows = isTruncated ? queryResult.rows.slice(0, plan.limit) : queryResult.rows;

    await client.query("ROLLBACK");

    const executionTimeMs = Date.now() - startTime;

    return {
      ok: true,
      payload: {
        plan,
        renderedSql,
        finalRows,
        isTruncated,
        executionTimeMs,
      },
    };
  } catch (error: unknown) {
    try {
      await client.query("ROLLBACK");
    } catch {}

    const err = error as { code?: string; message?: string };
    if (err.code === "57014") {
      return {
        ok: false,
        status: 504,
        error: "QUERY_TIMEOUT",
        message: "The report query exceeded the maximum allowed execution time.",
      };
    }

    return {
      ok: false,
      status: 503,
      error: "QUERY_EXECUTION_FAILED",
      message: "Database query execution failed.",
    };
  } finally {
    try {
      await client.end();
    } catch {}
  }
}

/**
 * Executes a declarative report in PREVIEW mode.
 * Preserves existing preview contracts with columnAlias and queryPlanSummary.
 */
export async function executeReportPreview(
  connectionId: string,
  userSubject: string,
  definition: ReportDefinition,
  mStore: ConnectionMetadataStore,
  sStore: SecretStore,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<ExecuteReportPreviewResult> {
  const result = await runReportQueryInternal(
    connectionId,
    userSubject,
    definition,
    mStore,
    sStore,
    timeoutMs,
  );

  if (!result.ok) {
    return result;
  }

  const { plan, renderedSql, finalRows, isTruncated, executionTimeMs } = result.payload;

  const columns: ReportPreviewColumn[] = plan.selects.map((s) => ({
    name: s.columnAlias,
    label: s.displayName,
    dataType: s.dataType,
    semanticType: s.semanticType,
    fieldId: s.fieldId,
  }));

  return {
    ok: true,
    status: 200,
    result: {
      columns,
      rows: finalRows,
      truncated: isTruncated,
      totalRowsReturned: finalRows.length,
      executionTimeMs,
      queryPlanSummary: {
        rootEntityId: plan.rootTable.entityId,
        joinedEntities: Array.from(new Set(plan.joins.map((j) => j.entityId))),
        filterCount: plan.where.length,
        sortCount: plan.orderBy.length,
        renderedSql,
      },
    },
  };
}

/**
 * Executes a declarative report in FULL EXECUTION mode for destination consumption (e.g. Google Sheets).
 *
 * Deterministic column ordering:
 * - ReportExecutionColumn[] order matches exact ReportDefinition.selectedFields order.
 * - Every row array's value index strictly aligns with columns[index].
 * - Column name is the human-readable header (displayName / alias).
 *
 * Explicit truncation semantics:
 * - totalRowsReturned: exact count of rows returned in payload (rows.length).
 * - truncated: true if result was capped at plan.limit and more rows existed in database.
 */
export async function executeReport(
  connectionId: string,
  userSubject: string,
  definition: ReportDefinition,
  mStore: ConnectionMetadataStore,
  sStore: SecretStore,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<ExecuteReportExecutionResult> {
  const result = await runReportQueryInternal(
    connectionId,
    userSubject,
    definition,
    mStore,
    sStore,
    timeoutMs,
  );

  if (!result.ok) {
    return result;
  }

  const { plan, finalRows, isTruncated, executionTimeMs } = result.payload;

  // Exact 1-to-1 deterministic column mapping matching selectedFields order
  const columns: ReportExecutionColumn[] = plan.selects.map((s) => ({
    name: s.displayName, // user-facing header label for Google Sheets
    fieldId: s.fieldId,
    dataType: s.dataType,
    semanticType: s.semanticType,
  }));

  return {
    ok: true,
    status: 200,
    result: {
      columns,
      rows: finalRows,
      truncated: isTruncated,
      totalRowsReturned: finalRows.length,
      executionTimeMs,
    },
  };
}
