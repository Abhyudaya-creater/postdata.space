import test from "node:test";
import assert from "node:assert/strict";
import { validateReadOnlySql } from "../packages/sql-safety/src/policy.js";

test("allows a simple SELECT", () => {
  assert.equal(validateReadOnlySql("SELECT 1").allowed, true);
});

test("rejects UPDATE", () => {
  assert.equal(validateReadOnlySql("UPDATE leads SET name='x'").allowed, false);
});

test("rejects multiple statements", () => {
  assert.equal(validateReadOnlySql("SELECT 1; SELECT 2").allowed, false);
});

test("rejects empty SQL", () => {
  assert.equal(validateReadOnlySql("   ").allowed, false);
});

test("rejects non-query SQL", () => {
  assert.equal(validateReadOnlySql("SHOW tables").allowed, false);
});