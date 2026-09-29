import type { IncomingMessage } from "node:http";
import { validatePostgresConnection } from "./connection.js";
import { testPostgresConnection } from "./postgres.js";
import { createConnection, resolveStoredConnection } from "./connection-service.js";
import { FirestoreConnectionMetadataStore } from "./connection-store.js";
import { GoogleSecretManagerStore } from "./secret-store.js";
import { executeReadOnlyReport } from "./report.js";
import { authenticateApiRequest, type AuthenticatedUser } from "./auth.js";

const MAX_BODY_BYTES = 1_000_000;

const metadataStore = new FirestoreConnectionMetadataStore();
const secretStore = new GoogleSecretManagerStore();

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

export async function handleTestConnection(body: unknown) {
  const validation = validatePostgresConnection(body);
  if (!validation.valid) {
    return { status: 400, body: { error: "VALIDATION_ERROR", details: validation.errors } };
  }

  const result = await testPostgresConnection(validation.value);
  if (!result.ok) return { status: 503, body: { error: result.code, message: result.message } };
  return { status: 200, body: result };
}

export async function handleCreateConnection(body: unknown, user: AuthenticatedUser) {
  const result = await createConnection(body, user.subject, metadataStore, secretStore);
  if (!result.ok) {
    return {
      status: result.status,
      body: { error: result.error, ...(result.details ? { details: result.details } : {}) },
    };
  }

  const { ownerSubject: _ownerSubject, ...safeConnection } = result.connection;
  return { status: 201, body: safeConnection };
}

export async function handleQueryReport(body: unknown, user: AuthenticatedUser) {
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
      metadataStore,
      secretStore,
    );

    if (!connection) {
      return { status: 404, body: { error: "CONNECTION_NOT_FOUND", message: "Connection was not found." } };
    }

    const result = await executeReadOnlyReport({
      connection,
      sql: value.sql,
      maxRows: typeof value.maxRows === "number" ? value.maxRows : undefined,
      timeoutMs: typeof value.timeoutMs === "number" ? value.timeoutMs : undefined,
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
