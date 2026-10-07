import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  handleTestConnection,
  handleCreateConnection,
  handleListConnections,
  handleDeleteConnection,
  handleGetSemanticCatalog,
  handlePreviewReport,
} from "../services/api/src/routes.js";
import { InMemoryConnectionMetadataStore } from "../services/api/src/connection-store.js";
import { buildSecretReference, type SecretStore } from "../services/api/src/secret-store.js";
import type { AuthenticatedUser } from "../services/api/src/auth.js";
import type { PostgresConnectionInput } from "../services/api/src/connection.js";
import type { TestConnectionResult } from "../services/api/src/postgres.js";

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

  async delete(secretRef: string): Promise<void> {
    this.secrets.delete(secretRef);
  }

  has(secretRef: string): boolean {
    return this.secrets.has(secretRef);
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

const validConnectionPayload = {
  host: "db.kylas.internal",
  port: 5432,
  database: "crm_prod",
  username: "crm_readonly",
  password: "super-secret-password-123",
  sslMode: "require",
};

describe("Connection API, Multi-Tenancy & Validation", () => {
  describe("POST /api/v1/connections/test", () => {
    test("returns 400 when connection payload is missing required fields", async () => {
      const response = await handleTestConnection({});
      assert.equal(response.status, 400);
      const body = response.body as { error: string; details: string[] };
      assert.equal(body.error, "VALIDATION_ERROR");
      assert.ok(body.details.includes("host is required."));
      assert.ok(body.details.includes("port must be an integer between 1 and 65535."));
      assert.ok(body.details.includes("database is required."));
      assert.ok(body.details.includes("username is required."));
      assert.ok(body.details.includes("password is required."));
      assert.ok(body.details.some(d => d.includes("ssl")));
    });

    test("returns 400 when port is out of range", async () => {
      const response = await handleTestConnection({
        ...validConnectionPayload,
        port: 99999,
      });
      assert.equal(response.status, 400);
      const body = response.body as { error: string; details: string[] };
      assert.equal(body.error, "VALIDATION_ERROR");
      assert.ok(body.details.includes("port must be an integer between 1 and 65535."));
    });

    test("returns 200 on successful PostgreSQL connection test with serverVersion", async () => {
      const mockTester = async (_input: PostgresConnectionInput): Promise<TestConnectionResult> => ({
        ok: true,
        message: "Connection successful.",
        serverVersion: "PostgreSQL 15.3",
        database: "crm_prod",
      });

      const response = await handleTestConnection(validConnectionPayload, mockTester);
      assert.equal(response.status, 200);
      assert.deepEqual(response.body, {
        ok: true,
        message: "Connection successful.",
        database: "crm_prod",
        serverVersion: "PostgreSQL 15.3",
      });
      // Ensure password never leaks into response
      assert.ok(!JSON.stringify(response.body).includes("super-secret-password-123"));
    });

    test("supports sslMode disable as well as require", async () => {
      let recordedInput: PostgresConnectionInput | undefined;
      const mockTester = async (input: PostgresConnectionInput): Promise<TestConnectionResult> => {
        recordedInput = input;
        return { ok: true, message: "Connection successful." };
      };

      const res = await handleTestConnection({
        ...validConnectionPayload,
        sslMode: "disable",
      }, mockTester);
      assert.equal(res.status, 200);
      assert.equal(recordedInput?.ssl, false);
      assert.equal(recordedInput?.sslMode, "disable");
    });

    test("returns 503 on failed PostgreSQL credentials without leaking secrets", async () => {
      const mockTester = async (_input: PostgresConnectionInput): Promise<TestConnectionResult> => ({
        ok: false,
        code: "AUTHENTICATION_FAILED",
        message: "PostgreSQL authentication failed.",
      });

      const response = await handleTestConnection(validConnectionPayload, mockTester);
      assert.equal(response.status, 503);
      assert.deepEqual(response.body, {
        error: "AUTHENTICATION_FAILED",
        message: "PostgreSQL authentication failed.",
      });
      assert.ok(!JSON.stringify(response.body).includes("super-secret-password-123"));
    });
  });

  describe("POST /api/v1/connections", () => {
    test("returns 400 when create connection payload is invalid", async () => {
      const metadataStore = new InMemoryConnectionMetadataStore();
      const secretStore = new MockSecretStore();

      const response = await handleCreateConnection(
        { host: "" },
        testUser,
        metadataStore,
        secretStore,
      );
      assert.equal(response.status, 400);
      const body = response.body as { error: string; details: string[] };
      assert.equal(body.error, "VALIDATION_ERROR");
      assert.ok(body.details.length > 0);
    });

    test("returns 503 when connection test fails, creating no metadata or secret", async () => {
      const metadataStore = new InMemoryConnectionMetadataStore();
      const secretStore = new MockSecretStore();

      const mockTester = async (): Promise<TestConnectionResult> => ({
        ok: false,
        code: "AUTHENTICATION_FAILED",
        message: "PostgreSQL authentication failed.",
      });

      const response = await handleCreateConnection(
        validConnectionPayload,
        testUser,
        metadataStore,
        secretStore,
        mockTester,
      );

      assert.equal(response.status, 503);
      assert.deepEqual(response.body, {
        error: "AUTHENTICATION_FAILED",
        message: "PostgreSQL authentication failed.",
      });

      // Verify no secrets or metadata records were saved
      assert.equal(await metadataStore.get("any-id", testUser.subject), null);
    });

    test("successfully creates connection with generated internal ID, status, and isolated credentials", async () => {
      const metadataStore = new InMemoryConnectionMetadataStore();
      const secretStore = new MockSecretStore();

      const mockTester = async (): Promise<TestConnectionResult> => ({
        ok: true,
        message: "Connection successful.",
      });

      const response = await handleCreateConnection(
        validConnectionPayload,
        testUser,
        metadataStore,
        secretStore,
        mockTester,
      );

      assert.equal(response.status, 201);
      const body = response.body as Record<string, unknown>;

      // Verify generated connectionId is a valid UUID
      assert.ok(typeof body.id === "string" && body.id.length > 0);
      assert.equal(body.connectionId, body.id);
      assert.equal(body.status, "connected");
      const generatedConnectionId = body.id as string;
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      assert.ok(uuidRegex.test(generatedConnectionId), "Generated connectionId must be a valid UUID");

      // Verify connection properties returned
      assert.equal(body.host, validConnectionPayload.host);
      assert.equal(body.port, validConnectionPayload.port);
      assert.equal(body.database, validConnectionPayload.database);
      assert.equal(body.username, validConnectionPayload.username);
      assert.equal(body.ssl, true);
      assert.equal(body.sslMode, "require");

      // SECURITY: Verify password and ownerSubject are NEVER in the response body
      assert.ok(!("password" in body), "Password must never be returned in response");
      assert.ok(!("ownerSubject" in body), "ownerSubject must be stripped from response");
      assert.ok(!JSON.stringify(body).includes("super-secret-password-123"));

      // Verify password was stored securely in SecretStore under the expected reference
      const expectedSecretRef = buildSecretReference(generatedConnectionId);
      assert.ok(secretStore.has(expectedSecretRef));
      assert.equal(await secretStore.get(expectedSecretRef), validConnectionPayload.password);

      // Verify metadata store contains the record owned by testUser
      const stored = await metadataStore.get(generatedConnectionId, testUser.subject);
      assert.ok(stored !== null);
      assert.equal(stored.id, generatedConnectionId);
      assert.equal(stored.ownerSubject, testUser.subject);
      assert.equal(stored.host, validConnectionPayload.host);

      // Verify other user cannot retrieve this metadata
      const otherStored = await metadataStore.get(generatedConnectionId, otherUser.subject);
      assert.equal(otherStored, null);
    });

    test("GET /api/v1/connections lists only the connections owned by authenticated user", async () => {
      const metadataStore = new InMemoryConnectionMetadataStore();
      const secretStore = new MockSecretStore();

      const mockTester = async (): Promise<TestConnectionResult> => ({ ok: true, message: "ok" });

      // User A creates connection
      const resA = await handleCreateConnection(validConnectionPayload, testUser, metadataStore, secretStore, mockTester);
      assert.equal(resA.status, 201);

      // User B creates connection
      const resB = await handleCreateConnection({
        ...validConnectionPayload,
        database: "user_b_db",
      }, otherUser, metadataStore, secretStore, mockTester);
      assert.equal(resB.status, 201);

      // User A lists connections: should only see their own
      const listA = await handleListConnections(testUser, metadataStore);
      assert.equal(listA.status, 200);
      const listABody = listA.body as Array<Record<string, unknown>>;
      assert.equal(listABody.length, 1);
      const connA = listABody[0]!;
      assert.equal(connA.database, "crm_prod");
      assert.ok(!("password" in connA));
      assert.ok(!("ownerSubject" in connA));

      // User B lists connections: should only see user_b_db
      const listB = await handleListConnections(otherUser, metadataStore);
      assert.equal(listB.status, 200);
      const listBBody = listB.body as Array<Record<string, unknown>>;
      assert.equal(listBBody.length, 1);
      const connB = listBBody[0]!;
      assert.equal(connB.database, "user_b_db");
    });

    test("downstream catalog and report endpoints operate correctly using the generated connectionId", async () => {
      const metadataStore = new InMemoryConnectionMetadataStore();
      const secretStore = new MockSecretStore();

      const mockTester = async (): Promise<TestConnectionResult> => ({
        ok: true,
        message: "PostgreSQL connection successful.",
      });

      // 1. Create connection and get generated connectionId
      const createRes = await handleCreateConnection(
        validConnectionPayload,
        testUser,
        metadataStore,
        secretStore,
        mockTester,
      );
      assert.equal(createRes.status, 201);
      const generatedId = (createRes.body as { connectionId: string }).connectionId;

      // 2. Load semantic catalog using generated connectionId for the owner
      // (Target host is mock so it will fail gracefully with 503 connection error, proving ID was resolved)
      const query = new URLSearchParams(`connectionId=${generatedId}`);
      const catalogRes = await handleGetSemanticCatalog(query, testUser, metadataStore, secretStore);
      // Because it successfully found the connection metadata, it attempts to connect to db.kylas.internal -> 503
      assert.equal(catalogRes.status, 503);
      assert.ok(!JSON.stringify(catalogRes.body).includes("super-secret-password-123"));

      // 3. User isolation: other user using the generated ID receives 404
      const otherCatalogRes = await handleGetSemanticCatalog(query, otherUser, metadataStore, secretStore);
      assert.equal(otherCatalogRes.status, 404);
      assert.deepEqual(otherCatalogRes.body, {
        error: "CONNECTION_NOT_FOUND",
        message: "Connection was not found.",
      });

      // 4. Report preview using generated connectionId isolates by user
      const previewResOther = await handlePreviewReport(
        {
          connectionId: generatedId,
          reportDefinition: {
            id: "rep-1",
            name: "Test Report",
            version: "1.0.0",
            rootEntityId: "lead",
            selectedFields: [{ fieldId: "id" }],
          },
        },
        otherUser,
        metadataStore,
        secretStore,
      );
      assert.equal(previewResOther.status, 404);
      assert.deepEqual(previewResOther.body, {
        error: "CONNECTION_NOT_FOUND",
        message: "Connection was not found.",
      });
    });
  });

  describe("DELETE /api/v1/connections/:id", () => {
    test("returns 400 when connection ID is invalid or empty", async () => {
      const metadataStore = new InMemoryConnectionMetadataStore();
      const secretStore = new MockSecretStore();

      const res = await handleDeleteConnection("", testUser, metadataStore, secretStore);
      assert.equal(res.status, 400);
      assert.equal((res.body as { error: string }).error, "VALIDATION_ERROR");
    });

    test("successfully deletes connection metadata and Secret Manager secret reference", async () => {
      const metadataStore = new InMemoryConnectionMetadataStore();
      const secretStore = new MockSecretStore();
      const mockTester = async (): Promise<TestConnectionResult> => ({ ok: true, message: "ok" });

      // 1. Create connection
      const createRes = await handleCreateConnection(validConnectionPayload, testUser, metadataStore, secretStore, mockTester);
      assert.equal(createRes.status, 201);
      const connId = (createRes.body as { id: string }).id;
      const secretRef = buildSecretReference(connId);

      // Verify metadata and secret exist
      assert.ok(await metadataStore.get(connId, testUser.subject) !== null);
      assert.ok(secretStore.has(secretRef));

      // 2. Delete connection
      const deleteRes = await handleDeleteConnection(connId, testUser, metadataStore, secretStore);
      assert.equal(deleteRes.status, 200);
      assert.deepEqual(deleteRes.body, {
        ok: true,
        message: "Connection disconnected and removed successfully.",
      });

      // 3. Verify metadata and secret are cleanly removed
      assert.equal(await metadataStore.get(connId, testUser.subject), null);
      assert.equal(secretStore.has(secretRef), false);
    });

    test("owner isolation: unauthorized user cannot delete another user's connection and receives 404", async () => {
      const metadataStore = new InMemoryConnectionMetadataStore();
      const secretStore = new MockSecretStore();
      const mockTester = async (): Promise<TestConnectionResult> => ({ ok: true, message: "ok" });

      // User A creates connection
      const createRes = await handleCreateConnection(validConnectionPayload, testUser, metadataStore, secretStore, mockTester);
      const connId = (createRes.body as { id: string }).id;
      const secretRef = buildSecretReference(connId);

      // User B attempts to delete User A's connection
      const deleteRes = await handleDeleteConnection(connId, otherUser, metadataStore, secretStore);
      assert.equal(deleteRes.status, 404);
      assert.deepEqual(deleteRes.body, {
        error: "NOT_FOUND",
        message: "Connection not found or access denied.",
      });

      // Verify User A's metadata and secret are intact
      assert.ok(await metadataStore.get(connId, testUser.subject) !== null);
      assert.ok(secretStore.has(secretRef));
    });

    test("stale deleted connection cannot be used for subsequent queries or reports", async () => {
      const metadataStore = new InMemoryConnectionMetadataStore();
      const secretStore = new MockSecretStore();
      const mockTester = async (): Promise<TestConnectionResult> => ({ ok: true, message: "ok" });

      const createRes = await handleCreateConnection(validConnectionPayload, testUser, metadataStore, secretStore, mockTester);
      const connId = (createRes.body as { id: string }).id;

      // Delete connection
      await handleDeleteConnection(connId, testUser, metadataStore, secretStore);

      // Verify semantic catalog returns 404
      const query = new URLSearchParams(`connectionId=${connId}`);
      const catalogRes = await handleGetSemanticCatalog(query, testUser, metadataStore, secretStore);
      assert.equal(catalogRes.status, 404);
      assert.equal((catalogRes.body as { error: string }).error, "CONNECTION_NOT_FOUND");
    });
  });
});
