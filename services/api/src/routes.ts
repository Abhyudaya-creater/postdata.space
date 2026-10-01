import type { IncomingMessage } from "node:http";
import { validatePostgresConnection, type PostgresConnectionInput } from "./connection.js";
import { testPostgresConnection, type TestConnectionResult } from "./postgres.js";
import { createConnection, resolveStoredConnection } from "./connection-service.js";
import { FirestoreConnectionMetadataStore } from "./connection-store.js";
import { GoogleSecretManagerStore, EnvironmentSecretStore } from "./secret-store.js";
import { executeReadOnlyReport } from "./report.js";
import { authenticateApiRequest, type AuthenticatedUser } from "./auth.js";
import { discoverCatalog } from "./discovery/discovery-service.js";
import { discoverSemanticCatalog } from "./semantic/semantic-service.js";
import { executeReport, executeReportPreview } from "./reporting/report-execution-service.js";
import type { ReportDefinition } from "../../../packages/shared/src/reporting.js";
import type { ConnectionMetadataStore } from "./connection-store.js";
import type { SecretStore } from "./secret-store.js";

const MAX_BODY_BYTES = 1_000_000;

let defaultMetadataStore: ConnectionMetadataStore | undefined;
let defaultSecretStore: SecretStore | undefined;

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

  const reportDefinition = value.reportDefinition as ReportDefinition;
  if (!reportDefinition || typeof reportDefinition !== "object") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "reportDefinition is required." } };
  }

  const result = await executeReportPreview(connectionId, user.subject, reportDefinition, mStore, sStore);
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

  const reportDefinition = value.reportDefinition as ReportDefinition;
  if (!reportDefinition || typeof reportDefinition !== "object") {
    return { status: 400, body: { error: "VALIDATION_ERROR", message: "reportDefinition is required." } };
  }

  const result = await executeReport(connectionId, user.subject, reportDefinition, mStore, sStore);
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


