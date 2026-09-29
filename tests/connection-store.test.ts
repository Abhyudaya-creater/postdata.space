import test from "node:test";
import assert from "node:assert/strict";
import { InMemoryConnectionMetadataStore } from "../services/api/src/connection-store.js";
import { buildSecretReference } from "../services/api/src/secret-store.js";

test("connection metadata never contains a password", async () => {
  const store = new InMemoryConnectionMetadataStore();
  const record = await store.create(
    {
      name: "CRM",
      host: "db.example.com",
      port: 5432,
      database: "crm",
      username: "readonly",
      ssl: true,
    },
    buildSecretReference("connection-1"),
  );

  assert.equal("password" in record, false);
  assert.equal(record.secretRef, "POSTDATA_DB_PASSWORD_connection-1");
});

test("stored connection metadata can be retrieved by id", async () => {
  const store = new InMemoryConnectionMetadataStore();
  const created = await store.create(
    {
      name: "CRM",
      host: "db.example.com",
      port: 5432,
      database: "crm",
      username: "readonly",
      ssl: true,
    },
    "POSTDATA_DB_PASSWORD_connection-1",
  );

  const found = await store.get(created.id);
  assert.deepEqual(found, created);
});
