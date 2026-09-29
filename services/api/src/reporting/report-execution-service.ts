import { Client } from "pg";
import type { ConnectionMetadataStore } from "../connection-store.js";
import type { SecretStore } from "../secret-store.js";
import { resolveStoredConnection } from "../connection-service.js";
import { discoverSemanticCatalog } from "../semantic/semantic-service.js";
import type {
  ReportDefinition,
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

export async function executeReportPreview(
  connectionId: string,
  userSubject: string,
  definition: ReportDefinition,
  mStore: ConnectionMetadataStore,
  sStore: SecretStore,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<ExecuteReportPreviewResult> {
  const startTime = Date.now();

  // 1. Resolve stored connection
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
    return {
      ok: false,
      status: 400,
      error: "VALIDATION_ERROR",
      message: "Report definition failed validation against semantic catalog.",
      details: validation.errors,
    };
  }

  // 4. Plan the query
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

  // 6. Execute against PostgreSQL database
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
    await client.query("SET LOCAL statement_timeout = $1", [timeoutMs]);

    const queryResult = await client.query({
      text: renderedSql,
      values: plan.parameters,
      rowMode: "array",
    });

    const isTruncated = queryResult.rows.length > plan.limit;
    const finalRows = isTruncated ? queryResult.rows.slice(0, plan.limit) : queryResult.rows;

    await client.query("ROLLBACK");

    const columns: ReportPreviewColumn[] = plan.selects.map((s) => ({
      name: s.columnAlias,
      label: s.displayName,
      dataType: s.dataType,
      semanticType: s.semanticType,
      fieldId: s.fieldId,
    }));

    const executionTimeMs = Date.now() - startTime;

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
