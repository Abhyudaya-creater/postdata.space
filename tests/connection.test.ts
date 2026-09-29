import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeConnection, validatePostgresConnection } from "../services/api/src/connection.js";

test("rejects incomplete PostgreSQL connection input", () => {
  const result = validatePostgresConnection({ host: "db.example.com" });
  assert.equal(result.valid, false);
});

test("accepts a complete PostgreSQL connection input", () => {
  const result = validatePostgresConnection({
    host: "db.example.com",
    port: 5432,
    database: "crm",
    username: "readonly",
    password: "not-a-real-secret",
    ssl: true,
  });

  assert.equal(result.valid, true);
});

test("sanitization removes the password", () => {
  const input = {
    host: "db.example.com",
    port: 5432,
    database: "crm",
    username: "readonly",
    password: "not-a-real-secret",
    ssl: true,
  };

  const safe = sanitizeConnection(input);
  assert.equal("password" in safe, false);
  assert.equal(safe.host, input.host);
});
