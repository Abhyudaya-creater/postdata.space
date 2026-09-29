import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  handleGetDiscoveryCatalog,
  handlePostDiscoveryCatalog,
} from "../services/api/src/routes.js";
import { InMemoryConnectionMetadataStore } from "../services/api/src/connection-store.js";
import type { SecretStore } from "../services/api/src/secret-store.js";
import type { AuthenticatedUser } from "../services/api/src/auth.js";

class MockSecretStore implements SecretStore {
  private readonly secrets = new Map<string, string>();

  async put(secretRef: string, secret: string): Promise<void> {
    this.secrets.set(secretRef, secret);
  }

  async get(secretRef: string): Promise<string> {
    const val = this.secrets.get(secretRef);
    if (!val) throw new Error("Secret not found");
    return val;
  }
}

const testUser: AuthenticatedUser = {
  subject: "google-user-12345",
  email: "analyst@example.com",
  emailVerified: true,
};

const otherUser: AuthenticatedUser = {
  subject: "google-user-99999",
  email: "intruder@example.com",
  emailVerified: true,
};

describe("discovery API routes", () => {
  test("GET /api/v1/discovery/catalog returns 400 when connectionId is missing", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();
    const query = new URLSearchParams("");

    const response = await handleGetDiscoveryCatalog(query, testUser, metadataStore, secretStore);
    assert.equal(response.status, 400);
    assert.deepEqual(response.body, {
      error: "VALIDATION_ERROR",
      message: "connectionId query parameter is required.",
    });
  });

  test("GET /api/v1/discovery/catalog returns 404 when connection does not exist", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();
    const query = new URLSearchParams("connectionId=non-existent-id");

    const response = await handleGetDiscoveryCatalog(query, testUser, metadataStore, secretStore);
    assert.equal(response.status, 404);
    assert.deepEqual(response.body, {
      error: "CONNECTION_NOT_FOUND",
      message: "Connection was not found.",
    });
  });

  test("GET /api/v1/discovery/catalog isolates connections by user subject (returns 404 for other user)", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    const connId1 = crypto.randomUUID();
    const record = await metadataStore.create(
      {
        ownerSubject: testUser.subject,
        name: "test-db",
        host: "127.0.0.1",
        port: 5432,
        database: "crm",
        username: "readonly",
        ssl: false,
      },
      "secret-ref-1",
      connId1,
    );
    await secretStore.put("secret-ref-1", "secret-password");

    // Attempt retrieval by otherUser
    const query = new URLSearchParams(`connectionId=${record.id}`);
    const response = await handleGetDiscoveryCatalog(query, otherUser, metadataStore, secretStore);
    assert.equal(response.status, 404);
    assert.deepEqual(response.body, {
      error: "CONNECTION_NOT_FOUND",
      message: "Connection was not found.",
    });
  });

  test("GET /api/v1/discovery/catalog returns 503 when target PostgreSQL host is unreachable", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    // Connection pointing to unreachable host/port
    const connId2 = crypto.randomUUID();
    const record = await metadataStore.create(
      {
        ownerSubject: testUser.subject,
        name: "unreachable-db",
        host: "192.0.2.1", // TEST-NET-1 (non-routable IP)
        port: 5432,
        database: "crm",
        username: "readonly",
        ssl: false,
      },
      "secret-ref-2",
      connId2,
    );
    await secretStore.put("secret-ref-2", "secret-password");

    const query = new URLSearchParams(`connectionId=${record.id}`);
    const response = await handleGetDiscoveryCatalog(query, testUser, metadataStore, secretStore);
    assert.equal(response.status, 503);
    const body = response.body as { error: string; message: string };
    assert.ok(["CONNECTION_TIMEOUT", "CONNECTION_REFUSED", "CONNECTION_FAILED"].includes(body.error));
  });

  test("POST /api/v1/discovery/catalog validates request body", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    const responseNull = await handlePostDiscoveryCatalog(null, testUser, metadataStore, secretStore);
    assert.equal(responseNull.status, 400);

    const responseEmpty = await handlePostDiscoveryCatalog({}, testUser, metadataStore, secretStore);
    assert.equal(responseEmpty.status, 400);
    assert.deepEqual(responseEmpty.body, {
      error: "VALIDATION_ERROR",
      message: "connectionId is required.",
    });
  });

  test("POST /api/v1/discovery/catalog returns 404 when connection not found", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    const response = await handlePostDiscoveryCatalog(
      { connectionId: "missing-conn-id" },
      testUser,
      metadataStore,
      secretStore,
    );
    assert.equal(response.status, 404);
  });
});
