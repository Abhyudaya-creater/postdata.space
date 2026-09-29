import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { executeReadOnlyReport } from "../services/api/src/report.js";

const connection = {
  host: "localhost",
  port: 5432,
  database: "test",
  username: "user",
  password: "secret",
  ssl: false,
};

describe("executeReadOnlyReport", () => {
  test("rejects unsafe SQL before opening a database connection", async () => {
    const result = await executeReadOnlyReport({ connection, sql: "DELETE FROM leads" });
    assert.deepEqual(result, { ok: false, code: "INVALID_SQL", message: "Only read-only SQL is allowed in Postdata v1." });
  });
  test("rejects invalid maxRows before opening a database connection", async () => {
    const result = await executeReadOnlyReport({ connection, sql: "SELECT 1", maxRows: 0 });
    assert.deepEqual(result, { ok: false, code: "INVALID_SQL", message: "maxRows must be a positive integer." });
  });
});