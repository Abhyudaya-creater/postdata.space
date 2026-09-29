import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { validateReadOnlySql } from "../packages/sql-safety/src/policy.js";

describe("validateReadOnlySql", () => {
  test("accepts SELECT and WITH queries", () => {
    assert.equal(validateReadOnlySql("SELECT 1").allowed, true);
    assert.equal(validateReadOnlySql("WITH x AS (SELECT 1) SELECT * FROM x").allowed, true);
  });
  test("rejects empty and multi-statement SQL", () => {
    assert.equal(validateReadOnlySql("").allowed, false);
    assert.equal(validateReadOnlySql("SELECT 1; SELECT 2").allowed, false);
  });
  test("rejects write and control statements", () => {
    assert.equal(validateReadOnlySql("DELETE FROM leads").allowed, false);
    assert.equal(validateReadOnlySql("SHOW search_path").allowed, false);
    assert.equal(validateReadOnlySql("SET statement_timeout = 1").allowed, false);
  });
  test("does not reject forbidden words inside literals or quoted identifiers", () => {
    assert.equal(validateReadOnlySql("SELECT 'DELETE FROM leads'").allowed, true);
    assert.equal(validateReadOnlySql('SELECT "UPDATE" FROM leads').allowed, true);
  });
  test("rejects non-query statements", () => {
    assert.equal(validateReadOnlySql("EXPLAIN SELECT 1").allowed, false);
  });
});