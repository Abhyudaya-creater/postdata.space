import { describe, expect, test } from "node:test";
import { validateReadOnlySql } from "../packages/sql-safety/src/policy.js";

describe("validateReadOnlySql", () => {
  test("accepts SELECT and WITH queries", () => {
    expect(validateReadOnlySql("SELECT 1").allowed).toBe(true);
    expect(validateReadOnlySql("WITH x AS (SELECT 1) SELECT * FROM x").allowed).toBe(true);
  });
  test("rejects empty and multi-statement SQL", () => {
    expect(validateReadOnlySql("").allowed).toBe(false);
    expect(validateReadOnlySql("SELECT 1; SELECT 2").allowed).toBe(false);
  });
  test("rejects write and control statements", () => {
    expect(validateReadOnlySql("DELETE FROM leads").allowed).toBe(false);
    expect(validateReadOnlySql("SHOW search_path").allowed).toBe(false);
    expect(validateReadOnlySql("SET statement_timeout = 1").allowed).toBe(false);
  });
  test("does not reject forbidden words inside literals or quoted identifiers", () => {
    expect(validateReadOnlySql("SELECT 'DELETE FROM leads'").allowed).toBe(true);
    expect(validateReadOnlySql('SELECT "UPDATE" FROM leads').allowed).toBe(true);
  });
  test("rejects non-query statements", () => {
    expect(validateReadOnlySql("EXPLAIN SELECT 1").allowed).toBe(false);
  });
});