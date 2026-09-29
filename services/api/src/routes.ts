import type { IncomingMessage } from "node:http";
import { validatePostgresConnection } from "./connection.js";
import { testPostgresConnection } from "./postgres.js";

export async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    if (Buffer.concat(chunks).length > 1_000_000) {
      throw new Error("Request body is too large.");
    }
  }

  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return null;

  return JSON.parse(raw);
}

export async function handleTestConnection(body: unknown) {
  const validation = validatePostgresConnection(body);

  if (!validation.valid) {
    return {
      status: 400,
      body: { error: "VALIDATION_ERROR", details: validation.errors },
    };
  }

  const result = await testPostgresConnection(validation.value);

  if (!result.ok) {
    return {
      status: 503,
      body: { error: result.code, message: result.message },
    };
  }

  return { status: 200, body: result };
}
