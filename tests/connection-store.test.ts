import test from "node:test";
import assert from "node:assert/strict";
import { InMemoryConnectionMetadataStore } from "../services/api/src/connection-store.js";
import { buildSecretReference } from "../services/api/src/secret-store.js";

const ownerA = "google-sub-a";
const ownerB = "google-sub-b";

function metadata() {
  return {
    ownerSubject: ownerA,
    name: "CRM",
    host: "db.example.com",
    port: 5432,
    database: "crm",
    username: "readonly",
    ssl: true,
  };
}

test("connection metadata never contains a password", async () => {
  const store = new InMemoryConnectionMetadataStore();
  const record = await store.create(
    metadata(),
    buildSecretReference("connection-1"),
  );

  assert.equal("password" in record, false);
  assert.equal(record.secretRef, "POSTDATA_DB_PASSWORD_connection-1");
});

test("stored connection metadata can be retrieved only by its owner", async () => {
  const store = new InMemoryConnectionMetadataStore();
  const created = await store.create(
    metadata(),
    "POSTDATA_DB_PASSWORD_connection-1",
  );

  assert.deepEqual(await store.get(created.id, ownerA), created);
  assert.equal(await store.get(created.id, ownerB), null);
});
