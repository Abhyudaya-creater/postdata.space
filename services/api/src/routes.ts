import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { validatePostgresConnection } from "./connection.js";
import { testPostgresConnection } from "./postgres.js";
import { createConnection, resolveStoredConnection } from "./connection-service.js";
import { InMemoryConnectionMetadataStore } from "./connection-store.js";
import { EnvironmentSecretStore } from "./secret-store.js";
import { executeReadOnlyReport } from "./report.js";

const MAX_BODY_BYTES = 1_000_000;

export type AuthResult =
  | { authorized: true }
  | { authorized: false; status: 401 | 503; body: { error: string; message: string } };

function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function authorizeApiRequest(request: IncomingMessage): AuthResult {
  const expected = process.env.POSTDATA_API_SHARED_SECRET;
  if (!expected) return { authorized: false, status: 503, body: { error: "AUTH_NOT_CONFIGURED", message: "API authentication is not configured." } };

  const authorization = request.headers.authorization ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  if (!token || !constantTimeEqual(token, expected)) {
    return { authorized: false, status: 401, body: { error: "UNAUTHORIZED", message: "A valid API authorization token is required." } };
  }
  return { authorized: true };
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
  if (!validation.valid) return { status: 400, body: { error: "VALIDATION_ERROR", details: validation.errors } };
  const result = await testPostgresConnection(validation.value);
  if (!result.ok) return { status: 503, body: { error: result.code, message: result.message } };
  return { status: 200, body: result };
}

const metadataStore = new InMemoryConnectionMetadataStore();
const secretStore = new EnvironmentSecretStore();

export async function handleCreateConnection(body: unknown) {
  const result = await createConnection(body, metadataStore, secretStore);
  if (!result.ok) return { status: result.status, body: { error: result.error, ...(result.details ? { details: result.details } : {}) } };
  return { status: 201, body: result.connection };
}

export async function handleQueryReport(body: unknown) {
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
    const connection = await resolveStoredConnection(value.connectionId, metadataStore, secretStore);
    if (!connection) return { status: 404, body: { error: "CONNECTION_NOT_FOUND", message: "Connection was not found." } };

    const result = await executeReadOnlyReport({
      connection,
      sql: value.sql,
      maxRows: typeof value.maxRows === "number" ? value.maxRows : undefined,
      timeoutMs: typeof value.timeoutMs === "number" ? value.timeoutMs : undefined,
    });

    if (!result.ok) {
      return { status: result.code === "INVALID_SQL" ? 400 : 503, body: { error: result.code, message: result.message } };
    }
    return { status: 200, body: result.result };
  } catch {
    return { status: 503, body: { error: "QUERY_FAILED", message: "The report query could not be executed." } };
  }
}
