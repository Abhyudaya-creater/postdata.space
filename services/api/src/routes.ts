import type { IncomingMessage } from "node:http";
import { validatePostgresConnection, type PostgresConnectionInput } from "./connection.js";
import { testPostgresConnection, type TestConnectionResult } from "./postgres.js";
import { createConnection, resolveStoredConnection, deleteStoredConnection } from "./connection-service.js";
import { FirestoreConnectionMetadataStore } from "./connection-store.js";
import { GoogleSecretManagerStore, EnvironmentSecretStore } from "./secret-store.js";
import { executeReadOnlyReport } from "./report.js";
import { authenticateApiRequest, type AuthenticatedUser } from "./auth.js";
import { discoverCatalog } from "./discovery/discovery-service.js";
import { discoverSemanticCatalog } from "./semantic/semantic-service.js";
import { executeReport, executeReportPreview } from "./reporting/report-execution-service.js";
import type { ReportDefinition } from "../../../packages/shared/src/reporting.js";
import type { ReportSpec } from "../../../packages/shared/src/ai.js";
import type { ConnectionMetadataStore } from "./connection-store.js";
import type { SecretStore } from "./secret-store.js";
import { recommendReports, queryReportSpec, getAiProvider } from "./ai/ai-service.js";
import type { AiProvider } from "./ai/ai-provider.js";

import type { ReportStore } from "./reporting/report-store.js";
import { FirestoreReportStore, InMemoryReportStore } from "./reporting/report-store.js";
import type { CreateStoredReportInput, StoredReport, UpdateStoredReportInput } from "../../../packages/shared/src/reporting.js";
import { PostAIAgent } from "./postai/postai-agent.js";
import type { PostAISessionStore } from "./postai/postai-types.js";
import { InMemoryPostAISessionStore } from "./postai/postai-session.js";
import { PostAIToolRegistry } from "./postai/postai-tools.js";

const MAX_BODY_BYTES = 1_000_000;

let defaultMetadataStore: ConnectionMetadataStore | undefined;
let defaultSecretStore: SecretStore | undefined;
let defaultReportStore: ReportStore | undefined;

export function getReportStore(): ReportStore {
  if (!defaultReportStore) {
    const project = process.env.GOOGLE_CLOUD_PROJECT ?? process.env.GCLOUD_PROJECT;
    defaultReportStore = new FirestoreReportStore(project);
  }
  return defaultReportStore;
}

export function setReportStore(store: ReportStore): void {
  defaultReportStore = store;
}

export function getMetadataStore(): ConnectionMetadataStore {
  if (!defaultMetadataStore) {
    defaultMetadataStore = new FirestoreConnectionMetadataStore();
  }
  return defaultMetadataStore;
}

export function getSecretStore(): SecretStore {
  if (!defaultSecretStore) {
    const project = process.env.GOOGLE_CLOUD_PROJECT ?? process.env.GCLOUD_PROJECT;
    if (project || process.env.NODE_ENV === "production" || process.env.K_SERVICE) {
      defaultSecretStore = new GoogleSecretManagerStore(project);
    } else {
      defaultSecretStore = new EnvironmentSecretStore();
    }
  }
  return defaultSecretStore;
}

export async function authenticateRequest(request: IncomingMessage) {
  return authenticateApiRequest(request);
}

export async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new Error("Request body is too large.");
    chunks.push(buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return null;
  return JSON.parse(raw);
}

export async function handleTestConnection(
  body: unknown,
  connectionTester: (input: PostgresConnectionInput) => Promise<TestConnectionResult> = testPostgresConnection,
) {
  const validation = validatePostgresConnection(body);
  if (!validation.valid) {
    return { status: 400, body: { error: "VALIDATION_ERROR", details: validation.errors } };
  }

  const result = await connectionTester(validation.value);
  if (!result.ok) return { status: 503, body: { error: result.code, message: result.message } };
  return {
    status: 200,
    body: {
      ok: true,
      message: result.message || "Connection successful.",
      database: validation.value.database,
      ...(result.serverVersion ? { serverVersion: result.serverVersion } : {}),
    },
  };
}

export async function handleCreateConnection(
  body: unknown,
  user: AuthenticatedUser,
  mStore: ConnectionMetadataStore = getMetadataStore(),
  sStore: SecretStore = getSecretStore(),
  connectionTester: (input: PostgresConnectionInput) => Promise<TestConnectionResult> = testPostgresConnection,
) {
  const result = await createConnection(body, user.subject, mStore, sStore, connectionTester);
  if (!result.ok) {
    return {
      status: result.status,
      body: {
        error: result.error,
        ...(result.message ? { message: result.message } : {}),
        ...(result.details ? { details: result.details } : {}),
      },
    };
  }

  const { ownerSubject: _ownerSubject, ...safeConnection } = result.connection;
  return {
    status: 201,
    body: {
      ...safeConnection,
      connectionId: safeConnection.id,
      status: "connected",
      sslMode: safeConnection.ssl ? "require" : "disable",
    },
  };
}

export async function handleListConnections(
  user: AuthenticatedUser,
  mStore: ConnectionMetadataStore = getMetadataStore(),
) {
  const connections = await mStore.listByOwner(user.subject);
  return {
    status: 200,
    body: connections.map(({ ownerSubject: _ownerSubject, ...safe }) => ({
      ...safe,
      connectionId: safe.id,
      status: "connected",
      sslMode: safe.ssl ? "require" : "disable",
    })),
  };
}

export async function handleDeleteConnection(
  id: string,
  user: AuthenticatedUser,
  mStore: ConnectionMetadataStore = getMetadataStore(),
  sStore: SecretStore = getSecretStore(),
) {
  if (!id || typeof id !== "string" || !id.trim()) {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "Connection ID is required." } };
  }

  const success = await deleteStoredConnection(id.trim(), user.subject, mStore, sStore);
  if (!success) {
    return { status: 404, body: { error: "NOT_FOUND", message: "Connection not found or access denied." } };
  }

  return { status: 200, body: { ok: true, message: "Connection disconnected and removed successfully." } };
}

export async function handleQueryReport(
  body: unknown,
  user: AuthenticatedUser,
  mStore: ConnectionMetadataStore = getMetadataStore(),
  sStore: SecretStore = getSecretStore(),
) {
  if (!body || typeof body !== "object") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "Request body must be an object." } };
  }

  const value = body as Record<string, unknown>;
  if (typeof value.connectionId !== "string" || !value.connectionId.trim()) {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "connectionId is required." } };
  }
  if (typeof value.sql !== "string") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "sql is required." } };
  }

  try {
    const connection = await resolveStoredConnection(
      value.connectionId,
      user.subject,
      mStore,
      sStore,
    );

    if (!connection) {
      return { status: 404, body: { error: "CONNECTION_NOT_FOUND", message: "Connection was not found." } };
    }

    const result = await executeReadOnlyReport({
      connection,
      sql: value.sql,
      ...(typeof value.maxRows === "number" ? { maxRows: value.maxRows } : {}),
      ...(typeof value.timeoutMs === "number" ? { timeoutMs: value.timeoutMs } : {}),
    });

    if (!result.ok) {
      return {
        status: result.code === "INVALID_SQL" ? 400 : 503,
        body: { error: result.code, message: result.message },
      };
    }

    return { status: 200, body: result.result };
  } catch {
    return { status: 503, body: { error: "QUERY_FAILED", message: "The report query could not be executed." } };
  }
}

export async function handleGetDiscoveryCatalog(
  query: URLSearchParams,
  user: AuthenticatedUser,
  mStore: ConnectionMetadataStore = getMetadataStore(),
  sStore: SecretStore = getSecretStore(),
) {
  const connectionId = query.get("connectionId") ?? "";
  if (!connectionId.trim()) {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "connectionId query parameter is required." } };
  }

  const schemaParam = query.get("schema");
  const schemaPattern = query.get("schemaPattern") ?? undefined;
  const includedSchemas = schemaParam ? schemaParam.split(",").map((s) => s.trim()).filter(Boolean) : undefined;

  const result = await discoverCatalog(
    connectionId,
    user.subject,
    mStore,
    sStore,
    {
      ...(includedSchemas ? { includedSchemas } : {}),
      ...(schemaPattern ? { schemaPattern } : {}),
    },
  );

  if (!result.ok) {
    return { status: result.status, body: { error: result.error, message: result.message } };
  }

  return { status: 200, body: result.catalog };
}

export async function handlePostDiscoveryCatalog(
  body: unknown,
  user: AuthenticatedUser,
  mStore: ConnectionMetadataStore = getMetadataStore(),
  sStore: SecretStore = getSecretStore(),
) {
  if (!body || typeof body !== "object") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "Request body must be an object." } };
  }

  const value = body as Record<string, unknown>;
  const connectionId = typeof value.connectionId === "string" ? value.connectionId.trim() : "";
  if (!connectionId) {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "connectionId is required." } };
  }

  const schemaPattern = typeof value.schemaPattern === "string" ? value.schemaPattern : undefined;
  let includedSchemas: string[] | undefined;
  if (Array.isArray(value.includedSchemas)) {
    includedSchemas = value.includedSchemas.filter((s): s is string => typeof s === "string");
  } else if (typeof value.schema === "string" && value.schema.trim()) {
    includedSchemas = [value.schema.trim()];
  }

  const result = await discoverCatalog(
    connectionId,
    user.subject,
    mStore,
    sStore,
    {
      ...(includedSchemas ? { includedSchemas } : {}),
      ...(schemaPattern ? { schemaPattern } : {}),
    },
  );

  if (!result.ok) {
    return { status: result.status, body: { error: result.error, message: result.message } };
  }

  return { status: 200, body: result.catalog };
}

export async function handleGetSemanticCatalog(
  query: URLSearchParams,
  user: AuthenticatedUser,
  mStore: ConnectionMetadataStore = getMetadataStore(),
  sStore: SecretStore = getSecretStore(),
) {
  const connectionId = query.get("connectionId") ?? "";
  if (!connectionId.trim()) {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "connectionId query parameter is required." } };
  }

  const schemaParam = query.get("schema");
  const schemaPattern = query.get("schemaPattern") ?? undefined;
  const includedSchemas = schemaParam ? schemaParam.split(",").map((s) => s.trim()).filter(Boolean) : undefined;

  const result = await discoverSemanticCatalog(
    connectionId,
    user.subject,
    mStore,
    sStore,
    {
      ...(includedSchemas ? { includedSchemas } : {}),
      ...(schemaPattern ? { schemaPattern } : {}),
    },
  );

  if (!result.ok) {
    return { status: result.status, body: { error: result.error, message: result.message } };
  }

  return { status: 200, body: result.catalog };
}

export async function handlePostSemanticCatalog(
  body: unknown,
  user: AuthenticatedUser,
  mStore: ConnectionMetadataStore = getMetadataStore(),
  sStore: SecretStore = getSecretStore(),
) {
  if (!body || typeof body !== "object") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "Request body must be an object." } };
  }

  const value = body as Record<string, unknown>;
  const connectionId = typeof value.connectionId === "string" ? value.connectionId.trim() : "";
  if (!connectionId) {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "connectionId is required." } };
  }

  const schemaPattern = typeof value.schemaPattern === "string" ? value.schemaPattern : undefined;
  let includedSchemas: string[] | undefined;
  if (Array.isArray(value.includedSchemas)) {
    includedSchemas = value.includedSchemas.filter((s): s is string => typeof s === "string");
  } else if (typeof value.schema === "string" && value.schema.trim()) {
    includedSchemas = [value.schema.trim()];
  }

  const result = await discoverSemanticCatalog(
    connectionId,
    user.subject,
    mStore,
    sStore,
    {
      ...(includedSchemas ? { includedSchemas } : {}),
      ...(schemaPattern ? { schemaPattern } : {}),
    },
  );

  if (!result.ok) {
    return { status: result.status, body: { error: result.error, message: result.message } };
  }

  return { status: 200, body: result.catalog };
}

export async function handlePreviewReport(
  body: unknown,
  user: AuthenticatedUser,
  mStore: ConnectionMetadataStore = getMetadataStore(),
  sStore: SecretStore = getSecretStore(),
) {
  if (!body || typeof body !== "object") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "Request body must be an object." } };
  }

  const value = body as Record<string, unknown>;
  const connectionId = typeof value.connectionId === "string" ? value.connectionId.trim() : "";
  if (!connectionId) {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "connectionId is required." } };
  }

  const reportDefinition = value.reportDefinition as ReportDefinition | undefined;
  const reportSpec = value.reportSpec as ReportSpec | undefined;
  const target = reportSpec || reportDefinition;
  if (!target || typeof target !== "object") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "reportDefinition is required." } };
  }

  const result = await executeReportPreview(connectionId, user.subject, target, mStore, sStore);
  if (!result.ok) {
    return {
      status: result.status,
      body: {
        error: result.error,
        message: result.message,
        ...(result.details ? { details: result.details } : {}),
      },
    };
  }

  return { status: 200, body: result.result };
}

export async function handleExecuteReport(
  body: unknown,
  user: AuthenticatedUser,
  mStore: ConnectionMetadataStore = getMetadataStore(),
  sStore: SecretStore = getSecretStore(),
) {
  if (!body || typeof body !== "object") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "Request body must be an object." } };
  }

  const value = body as Record<string, unknown>;
  const connectionId = typeof value.connectionId === "string" ? value.connectionId.trim() : "";
  if (!connectionId) {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "connectionId is required." } };
  }

  const reportDefinition = value.reportDefinition as ReportDefinition | undefined;
  const reportSpec = value.reportSpec as ReportSpec | undefined;
  const target = reportSpec || reportDefinition;
  if (!target || typeof target !== "object") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "reportDefinition is required." } };
  }

  const result = await executeReport(connectionId, user.subject, target, mStore, sStore);
  if (!result.ok) {
    return {
      status: result.status,
      body: {
        error: result.error,
        message: result.message,
        ...(result.details ? { details: result.details } : {}),
      },
    };
  }

  return { status: 200, body: result.result };
}

export async function handleAiRecommend(
  body: unknown,
  user: AuthenticatedUser,
  mStore: ConnectionMetadataStore = getMetadataStore(),
  sStore: SecretStore = getSecretStore(),
  aiProvider: AiProvider = getAiProvider(),
) {
  if (!body || typeof body !== "object") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "Request body must be an object." } };
  }

  const value = body as Record<string, unknown>;
  const connectionId = typeof value.connectionId === "string" ? value.connectionId.trim() : "";
  if (!connectionId) {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "connectionId is required." } };
  }

  const maxRecommendations = typeof value.maxRecommendations === "number" ? value.maxRecommendations : 6;

  const result = await recommendReports(connectionId, user.subject, maxRecommendations, mStore, sStore, aiProvider);
  if (!result.ok) {
    return {
      status: result.status,
      body: {
        error: result.error,
        message: result.message,
        ...(result.details ? { details: result.details } : {}),
      },
    };
  }

  return {
    status: 200,
    body: {
      recommendations: result.recommendations,
      count: result.count,
    },
  };
}

export async function handleAiQuery(
  body: unknown,
  user: AuthenticatedUser,
  mStore: ConnectionMetadataStore = getMetadataStore(),
  sStore: SecretStore = getSecretStore(),
  aiProvider: AiProvider = getAiProvider(),
) {
  if (!body || typeof body !== "object") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "Request body must be an object." } };
  }

  const value = body as Record<string, unknown>;
  const connectionId = typeof value.connectionId === "string" ? value.connectionId.trim() : "";
  if (!connectionId) {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "connectionId is required." } };
  }

  const prompt = typeof value.prompt === "string" ? value.prompt.trim() : "";
  if (!prompt) {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "prompt is required." } };
  }

  const result = await queryReportSpec(connectionId, user.subject, prompt, mStore, sStore, aiProvider);
  if (!result.ok) {
    return {
      status: result.status,
      body: {
        error: result.error,
        message: result.message,
        ...(result.details ? { details: result.details } : {}),
      },
    };
  }

  return {
    status: 200,
    body: {
      reportSpec: result.reportSpec,
      explanation: result.explanation,
    },
  };
}

const VALID_CHART_TYPES = new Set(["table", "bar", "column", "line", "pie", "donut"]);
const VALID_AGGREGATIONS = new Set(["count", "count_distinct", "sum", "avg", "min", "max"]);
const VALID_TIME_GRAINS = new Set(["day", "week", "month", "quarter", "year"]);

export function validateReportSpec(spec: unknown): { valid: true; value: ReportSpec } | { valid: false; errors: string[] } {
  if (!spec || typeof spec !== "object") {
    return { valid: false, errors: ["ReportSpec must be a non-null object."] };
  }

  const s = spec as Record<string, unknown>;
  const errors: string[] = [];

  const primaryEntityId = typeof s.primaryEntityId === "string" ? s.primaryEntityId.trim() : "";
  if (!primaryEntityId) {
    errors.push("primaryEntityId is required.");
  }

  const chartType = typeof s.chartType === "string" ? s.chartType.trim().toLowerCase() : "";
  if (!VALID_CHART_TYPES.has(chartType)) {
    errors.push(`Invalid chartType '${s.chartType}'. Must be one of: table, bar, column, line, pie, donut.`);
  }

  if (!Array.isArray(s.measures) || s.measures.length === 0) {
    errors.push("measures must be a non-empty array.");
  } else {
    for (let i = 0; i < s.measures.length; i++) {
      const m = s.measures[i];
      if (!m || typeof m !== "object") {
        errors.push(`measures[${i}] must be an object.`);
        continue;
      }
      const mObj = m as Record<string, unknown>;
      if (!mObj.fieldId || typeof mObj.fieldId !== "string" || !mObj.fieldId.trim()) {
        errors.push(`measures[${i}].fieldId is required.`);
      }
      const agg = typeof mObj.aggregation === "string" ? mObj.aggregation.trim().toLowerCase() : "";
      if (!agg || !VALID_AGGREGATIONS.has(agg)) {
        errors.push(`measures[${i}].aggregation '${mObj.aggregation}' is invalid. Must be one of: count, count_distinct, sum, avg, min, max.`);
      }
    }
  }

  if (s.timeDimension !== undefined && s.timeDimension !== null) {
    if (typeof s.timeDimension !== "object") {
      errors.push("timeDimension must be an object.");
    } else {
      const td = s.timeDimension as Record<string, unknown>;
      if (!td.fieldId || typeof td.fieldId !== "string" || !td.fieldId.trim()) {
        errors.push("timeDimension.fieldId is required.");
      }
      const grain = typeof td.grain === "string" ? td.grain.trim().toLowerCase() : "";
      if (!grain || !VALID_TIME_GRAINS.has(grain)) {
        errors.push(`timeDimension.grain '${td.grain}' is invalid. Must be one of: day, week, month, quarter, year.`);
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return { valid: true, value: spec as ReportSpec };
}

export async function handleCreateReport(
  body: unknown,
  user: AuthenticatedUser,
  rStore: ReportStore = getReportStore(),
  mStore: ConnectionMetadataStore = getMetadataStore(),
  sStore: SecretStore = getSecretStore(),
) {
  if (!body || typeof body !== "object") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "Request body must be an object." } };
  }

  const value = body as Record<string, unknown>;
  const connectionId = typeof value.connectionId === "string" ? value.connectionId.trim() : "";
  if (!connectionId) {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "connectionId is required." } };
  }

  const connection = await resolveStoredConnection(connectionId, user.subject, mStore, sStore);
  if (!connection) {
    return { status: 404, body: { error: "CONNECTION_NOT_FOUND", message: "Connection was not found." } };
  }

  const specCandidate = value.spec ?? value.reportSpec;
  const specValidation = validateReportSpec(specCandidate);
  if (!specValidation.valid) {
    return {
      status: 400,
      body: {
        error: "VALIDATION_ERROR",
        message: "Invalid ReportSpec.",
        details: specValidation.errors,
      },
    };
  }

  const name = typeof value.name === "string" && value.name.trim()
    ? value.name.trim()
    : typeof value.title === "string" && value.title.trim()
    ? value.title.trim()
    : specValidation.value.title || "Untitled Report";

  const report = await rStore.create(
    {
      connectionId,
      name,
      spec: specValidation.value,
    },
    user.subject,
  );

  return { status: 201, body: report };
}

export async function handleListReports(
  query: URLSearchParams,
  user: AuthenticatedUser,
  rStore: ReportStore = getReportStore(),
  mStore: ConnectionMetadataStore = getMetadataStore(),
  sStore: SecretStore = getSecretStore(),
) {
  const connectionId = query.get("connectionId")?.trim() || "";
  if (connectionId) {
    const connection = await resolveStoredConnection(connectionId, user.subject, mStore, sStore);
    if (!connection) {
      return { status: 404, body: { error: "CONNECTION_NOT_FOUND", message: "Connection was not found." } };
    }
    const reports = await rStore.listByConnection(connectionId, user.subject);
    return { status: 200, body: { reports, count: reports.length } };
  }

  const reports = await rStore.listByOwner(user.subject);
  return { status: 200, body: { reports, count: reports.length } };
}

export async function handleGetReport(
  id: string,
  user: AuthenticatedUser,
  rStore: ReportStore = getReportStore(),
) {
  if (!id || typeof id !== "string") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "Report id is required." } };
  }

  const report = await rStore.get(id.trim(), user.subject);
  if (!report) {
    return { status: 404, body: { error: "REPORT_NOT_FOUND", message: "Report was not found." } };
  }

  return { status: 200, body: report };
}

export async function handleUpdateReport(
  id: string,
  body: unknown,
  user: AuthenticatedUser,
  rStore: ReportStore = getReportStore(),
) {
  if (!id || typeof id !== "string") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "Report id is required." } };
  }

  const existing = await rStore.get(id.trim(), user.subject);
  if (!existing) {
    return { status: 404, body: { error: "REPORT_NOT_FOUND", message: "Report was not found." } };
  }

  if (!body || typeof body !== "object") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "Request body must be an object." } };
  }

  const value = body as Record<string, unknown>;
  const name = typeof value.name === "string" && value.name.trim()
    ? value.name.trim()
    : typeof value.title === "string" && value.title.trim()
    ? value.title.trim()
    : undefined;

  let spec: ReportSpec | undefined;
  const specCandidate = value.spec ?? value.reportSpec;
  if (specCandidate !== undefined) {
    const specValidation = validateReportSpec(specCandidate);
    if (!specValidation.valid) {
      return {
        status: 400,
        body: {
          error: "VALIDATION_ERROR",
          message: "Invalid ReportSpec.",
          details: specValidation.errors,
        },
      };
    }
    spec = specValidation.value;
  }

  const updated = await rStore.update(id.trim(), user.subject, {
    ...(name ? { name } : {}),
    ...(spec ? { spec } : {}),
  });

  return { status: 200, body: updated };
}

export async function handleDeleteReport(
  id: string,
  user: AuthenticatedUser,
  rStore: ReportStore = getReportStore(),
) {
  if (!id || typeof id !== "string") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "Report id is required." } };
  }

  const success = await rStore.delete(id.trim(), user.subject);
  if (!success) {
    return { status: 404, body: { error: "REPORT_NOT_FOUND", message: "Report was not found." } };
  }

  return { status: 200, body: { ok: true, message: "Report deleted successfully." } };
}

let defaultPostAiSessionStore: PostAISessionStore | undefined;

export function getPostAiSessionStore(): PostAISessionStore {
  if (!defaultPostAiSessionStore) {
    defaultPostAiSessionStore = new InMemoryPostAISessionStore();
  }
  return defaultPostAiSessionStore;
}

export function setPostAiSessionStore(store: PostAISessionStore): void {
  defaultPostAiSessionStore = store;
}

export async function handlePostAiChat(
  body: unknown,
  user: AuthenticatedUser,
  mStore: ConnectionMetadataStore = getMetadataStore(),
  sStore: SecretStore = getSecretStore(),
  sessionStore: PostAISessionStore = getPostAiSessionStore(),
  aiProvider: AiProvider = getAiProvider(),
) {
  if (!body || typeof body !== "object") {
    return {
      status: 400,
      body: { error: "VALIDATION_ERROR", message: "Request body must be an object." },
    };
  }

  const { conversationId, message } = body as Record<string, unknown>;

  if (!conversationId || typeof conversationId !== "string" || !conversationId.trim()) {
    return {
      status: 400,
      body: { error: "VALIDATION_ERROR", message: "conversationId is required." },
    };
  }

  if (!message || typeof message !== "string" || !message.trim()) {
    return {
      status: 400,
      body: { error: "VALIDATION_ERROR", message: "message is required." },
    };
  }

  const agent = new PostAIAgent(mStore, sStore, sessionStore, new PostAIToolRegistry(), aiProvider);
  const result = await agent.chat(user.subject, conversationId.trim(), message.trim());

  if (!result.ok) {
    return {
      status: result.status,
      body: { error: result.error, message: result.message, details: result.details },
    };
  }

  return {
    status: 200,
    body: {
      conversationId: result.conversationId,
      message: result.message,
      toolCalls: result.toolCalls,
      artifacts: result.artifacts,
    },
  };
}

export async function handleCreatePostAiConversation(
  body: unknown,
  user: AuthenticatedUser,
  mStore: ConnectionMetadataStore = getMetadataStore(),
  sStore: SecretStore = getSecretStore(),
  sessionStore: PostAISessionStore = getPostAiSessionStore(),
) {
  if (!body || typeof body !== "object") {
    return {
      status: 400,
      body: { error: "VALIDATION_ERROR", message: "Request body must be an object." },
    };
  }

  const { connectionId, title } = body as Record<string, unknown>;

  if (!connectionId || typeof connectionId !== "string" || !connectionId.trim()) {
    return {
      status: 400,
      body: { error: "VALIDATION_ERROR", message: "connectionId is required." },
    };
  }

  const connection = await resolveStoredConnection(
    connectionId.trim(),
    user.subject,
    mStore,
    sStore,
  );
  if (!connection) {
    return {
      status: 404,
      body: { error: "CONNECTION_NOT_FOUND", message: "Connection was not found or access is denied." },
    };
  }

  const convTitle = typeof title === "string" && title.trim() ? title.trim() : "New Data Conversation";
  const conversation = await sessionStore.createConversation({
    ownerSubject: user.subject,
    connectionId: connectionId.trim(),
    title: convTitle,
  });

  return {
    status: 200,
    body: {
      ok: true,
      conversation,
    },
  };
}

export async function handleListPostAiConversations(
  query: URLSearchParams,
  user: AuthenticatedUser,
  sessionStore: PostAISessionStore = getPostAiSessionStore(),
) {
  const connectionId = query.get("connectionId") || undefined;
  const conversations = await sessionStore.listConversations(user.subject, connectionId);

  return {
    status: 200,
    body: {
      ok: true,
      conversations,
    },
  };
}




