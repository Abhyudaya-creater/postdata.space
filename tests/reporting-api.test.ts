import test, { describe } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { handleExecuteReport, handlePreviewReport } from "../services/api/src/routes.js";
import { InMemoryConnectionMetadataStore } from "../services/api/src/connection-store.js";
import type { SecretStore } from "../services/api/src/secret-store.js";
import type { AuthenticatedUser } from "../services/api/src/auth.js";
import type { ReportDefinition } from "../packages/shared/src/reporting.js";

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

const validReportDef: ReportDefinition = {
  id: "test_report",
  name: "Test Report",
  version: "1.0.0",
  rootEntityId: "lead",
  selectedFields: [{ fieldId: "lead.id" }],
};

describe("reporting API routes", () => {
  test("POST /api/v1/reports/preview returns 400 when body is null or not an object", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    const response = await handlePreviewReport(null, testUser, metadataStore, secretStore);
    assert.equal(response.status, 400);
    assert.deepEqual(response.body, {
      error: "VALIDATION_ERROR",
      message: "Request body must be an object.",
    });
  });

  test("POST /api/v1/reports/preview returns 400 when connectionId is missing", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    const response = await handlePreviewReport(
      { reportDefinition: validReportDef },
      testUser,
      metadataStore,
      secretStore,
    );
    assert.equal(response.status, 400);
    assert.deepEqual(response.body, {
      error: "VALIDATION_ERROR",
      message: "connectionId is required.",
    });
  });

  test("POST /api/v1/reports/preview returns 400 when reportDefinition is missing", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    const response = await handlePreviewReport(
      { connectionId: "conn-123" },
      testUser,
      metadataStore,
      secretStore,
    );
    assert.equal(response.status, 400);
    assert.deepEqual(response.body, {
      error: "VALIDATION_ERROR",
      message: "reportDefinition is required.",
    });
  });

  test("POST /api/v1/reports/preview returns 404 when connection does not exist", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    const response = await handlePreviewReport(
      { connectionId: "non-existent-id", reportDefinition: validReportDef },
      testUser,
      metadataStore,
      secretStore,
    );
    assert.equal(response.status, 404);
    assert.deepEqual(response.body, {
      error: "CONNECTION_NOT_FOUND",
      message: "Connection was not found.",
    });
  });

  test("POST /api/v1/reports/preview isolates connections by user subject", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    const connId1 = crypto.randomUUID();
    await metadataStore.create(
      {
        ownerSubject: testUser.subject,
        name: "test-db",
        host: "127.0.0.1",
        port: 5432,
        database: "mydb",
        username: "user",
        ssl: false,
      },
      "secret-ref-1",
      connId1,
    );
    await secretStore.put("secret-ref-1", "supersecret");

    // Other user attempts to preview report using testUser's connection
    const response = await handlePreviewReport(
      { connectionId: connId1, reportDefinition: validReportDef },
      otherUser,
      metadataStore,
      secretStore,
    );

    assert.equal(response.status, 404);
    assert.deepEqual(response.body, {
      error: "CONNECTION_NOT_FOUND",
      message: "Connection was not found.",
    });
  });

  test("POST /api/v1/reports/preview returns 503 when host is unreachable without leaking credentials", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    const unreachableConnId = crypto.randomUUID();
    await metadataStore.create(
      {
        ownerSubject: testUser.subject,
        name: "unreachable-db",
        host: "192.0.2.1", // TEST-NET unreachable IP
        port: 5432,
        database: "mydb",
        username: "postgres_user",
        ssl: false,
      },
      "secret-ref-unreachable",
      unreachableConnId,
    );
    await secretStore.put("secret-ref-unreachable", "supersecretpassword123");

    const response = await handlePreviewReport(
      { connectionId: unreachableConnId, reportDefinition: validReportDef },
      testUser,
      metadataStore,
      secretStore,
    );

    assert.equal(response.status, 503);
    const body = response.body as { error: string; message: string };
    assert.ok(body.error);
    // Crucial: ensure database password never leaks in the response
    const jsonStr = JSON.stringify(response.body);
    assert.ok(!jsonStr.includes("supersecretpassword123"));
  });

  test("POST /api/v1/reports/execute returns 400 when body is null or not an object", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    const response = await handleExecuteReport(null, testUser, metadataStore, secretStore);
    assert.equal(response.status, 400);
    assert.deepEqual(response.body, {
      error: "VALIDATION_ERROR",
      message: "Request body must be an object.",
    });
  });

  test("POST /api/v1/reports/execute returns 400 when connectionId is missing", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    const response = await handleExecuteReport(
      { reportDefinition: validReportDef },
      testUser,
      metadataStore,
      secretStore,
    );
    assert.equal(response.status, 400);
    assert.deepEqual(response.body, {
      error: "VALIDATION_ERROR",
      message: "connectionId is required.",
    });
  });

  test("POST /api/v1/reports/execute returns 400 when reportDefinition is missing", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    const response = await handleExecuteReport(
      { connectionId: "conn-123" },
      testUser,
      metadataStore,
      secretStore,
    );
    assert.equal(response.status, 400);
    assert.deepEqual(response.body, {
      error: "VALIDATION_ERROR",
      message: "reportDefinition is required.",
    });
  });

  test("POST /api/v1/reports/execute returns 404 when connection does not exist", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    const response = await handleExecuteReport(
      { connectionId: "non-existent-id", reportDefinition: validReportDef },
      testUser,
      metadataStore,
      secretStore,
    );
    assert.equal(response.status, 404);
    assert.deepEqual(response.body, {
      error: "CONNECTION_NOT_FOUND",
      message: "Connection was not found.",
    });
  });

  test("POST /api/v1/reports/execute isolates connections by user subject", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    const connId1 = crypto.randomUUID();
    await metadataStore.create(
      {
        ownerSubject: testUser.subject,
        name: "test-db",
        host: "127.0.0.1",
        port: 5432,
        database: "mydb",
        username: "user",
        ssl: false,
      },
      "secret-ref-1",
      connId1,
    );
    await secretStore.put("secret-ref-1", "supersecret");

    // Other user attempts to execute report using testUser's connection
    const response = await handleExecuteReport(
      { connectionId: connId1, reportDefinition: validReportDef },
      otherUser,
      metadataStore,
      secretStore,
    );

    assert.equal(response.status, 404);
    assert.deepEqual(response.body, {
      error: "CONNECTION_NOT_FOUND",
      message: "Connection was not found.",
    });
  });

  test("POST /api/v1/reports/execute returns 503 when host is unreachable without leaking credentials", async () => {
    const metadataStore = new InMemoryConnectionMetadataStore();
    const secretStore = new MockSecretStore();

    const unreachableConnId = crypto.randomUUID();
    await metadataStore.create(
      {
        ownerSubject: testUser.subject,
        name: "unreachable-db",
        host: "192.0.2.1", // TEST-NET unreachable IP
        port: 5432,
        database: "mydb",
        username: "postgres_user",
        ssl: false,
      },
      "secret-ref-unreachable",
      unreachableConnId,
    );
    await secretStore.put("secret-ref-unreachable", "supersecretpassword123");

    const response = await handleExecuteReport(
      { connectionId: unreachableConnId, reportDefinition: validReportDef },
      testUser,
      metadataStore,
      secretStore,
    );

    assert.equal(response.status, 503);
    const body = response.body as { error: string; message: string };
    assert.ok(body.error);
    const jsonStr = JSON.stringify(response.body);
    assert.ok(!jsonStr.includes("supersecretpassword123"));
  });
});

