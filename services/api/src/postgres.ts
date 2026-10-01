import { Client } from "pg";
import type { PostgresConnectionInput } from "./connection.js";

const DEFAULT_CONNECTION_TIMEOUT_MS = 5_000;

export type TestConnectionResult =
  | {
      ok: true;
      message: string;
      serverVersion?: string;
      database?: string;
    }
  | {
      ok: false;
      code:
        | "CONNECTION_TIMEOUT"
        | "AUTHENTICATION_FAILED"
        | "CONNECTION_REFUSED"
        | "DNS_ERROR"
        | "TLS_ERROR"
        | "CONNECTION_FAILED";
      message: string;
    };

function classifyPostgresError(error: unknown): Extract<TestConnectionResult, { ok: false }> {
  const value = error as { code?: string; message?: string; name?: string };
  const code = value?.code;
  const message = value?.message ?? "PostgreSQL connection failed.";

  if (code === "ETIMEDOUT") {
    return { ok: false, code: "CONNECTION_TIMEOUT", message: "PostgreSQL connection timed out." };
  }

  if (code === "ECONNREFUSED") {
    return { ok: false, code: "CONNECTION_REFUSED", message: "PostgreSQL server refused the connection." };
  }

  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return { ok: false, code: "DNS_ERROR", message: "PostgreSQL host could not be resolved." };
  }

  if (code === "28P01" || code === "28000") {
    return { ok: false, code: "AUTHENTICATION_FAILED", message: "PostgreSQL authentication failed." };
  }

  if (
    code?.startsWith("SELF_SIGNED_") ||
    code?.startsWith("CERT_") ||
    value?.name === "Error" && /certificate|tls|ssl/i.test(message)
  ) {
    return { ok: false, code: "TLS_ERROR", message: "PostgreSQL TLS/SSL negotiation failed." };
  }

  return { ok: false, code: "CONNECTION_FAILED", message: "PostgreSQL connection failed." };
}

export async function testPostgresConnection(
  input: PostgresConnectionInput,
  timeoutMs = DEFAULT_CONNECTION_TIMEOUT_MS,
): Promise<TestConnectionResult> {
  const client = new Client({
    host: input.host,
    port: input.port,
    database: input.database,
    user: input.username,
    password: input.password,
    ssl: input.ssl,
    connectionTimeoutMillis: timeoutMs,
  });

  try {
    await client.connect();
    const versionRes = await client.query("SHOW server_version");
    const serverVersion = versionRes.rows[0]?.server_version || "PostgreSQL";
    return {
      ok: true,
      message: "Connection successful.",
      serverVersion,
      database: input.database,
    };
  } catch (error) {
    return classifyPostgresError(error);
  } finally {
    try {
      await client.end();
    } catch {
      // Preserve the original connection result if cleanup fails.
    }
  }
}

export { classifyPostgresError };
