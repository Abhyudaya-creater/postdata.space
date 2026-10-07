import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  handleCreateReport,
  handleDeleteReport,
  handleGetReport,
  handleListReports,
  handleUpdateReport,
} from "../services/api/src/routes.js";
import {
  InMemoryReportStore,
} from "../services/api/src/reporting/report-store.js";
import { InMemoryConnectionMetadataStore } from "../services/api/src/connection-store.js";
import type { SecretStore } from "../services/api/src/secret-store.js";
import type { AuthenticatedUser } from "../services/api/src/auth.js";
import type { ReportSpec } from "../packages/shared/src/ai.js";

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

const userA: AuthenticatedUser = {
  subject: "google-user-alice-111",
  email: "alice@example.com",
  emailVerified: true,
};

const userB: AuthenticatedUser = {
  subject: "google-user-bob-222",
  email: "bob@example.com",
  emailVerified: true,
};

const validReportSpec: ReportSpec = {
  id: "spec-lead-summary",
  title: "Lead Stage Summary",
  description: "Total leads grouped by stage",
  primaryEntityId: "lead",
  dimensions: [
    { fieldId: "lead.lead_stage_name", alias: "Stage" },
  ],
  measures: [
    { fieldId: "lead.id", aggregation: "count", alias: "Total Leads" },
  ],
  timeDimension: {
    fieldId: "lead.created_at",
    grain: "month",
    alias: "Creation Month",
  },
  chartType: "column",
  limit: 100,
};

describe("Phase C: Report Persistence & Security Isolation", () => {
  async function setupStores() {
    const mStore = new InMemoryConnectionMetadataStore();
    const sStore = new MockSecretStore();
    const rStore = new InMemoryReportStore();

    // Alice's connection
    const aliceConn = await mStore.create(
      {
        ownerSubject: userA.subject,
        name: "Alice DB",
        host: "alice-db.example.com",
        port: 5432,
        database: "alice_tenant",
        username: "alice_user",
        ssl: true,
      },
      "sec-alice-1",
      "conn-alice-123",
    );
    await sStore.put("sec-alice-1", "super-secret-password-alice");

    // Bob's connection
    const bobConn = await mStore.create(
      {
        ownerSubject: userB.subject,
        name: "Bob DB",
        host: "bob-db.example.com",
        port: 5432,
        database: "bob_tenant",
        username: "bob_user",
        ssl: true,
      },
      "sec-bob-1",
      "conn-bob-456",
    );
    await sStore.put("sec-bob-1", "super-secret-password-bob");

    return { mStore, sStore, rStore, aliceConn, bobConn };
  }

  // 1. ReportStore unit behavior
  test("InMemoryReportStore: creates, gets, lists, updates, and deletes with owner isolation", async () => {
    const store = new InMemoryReportStore();

    const created = await store.create(
      {
        connectionId: "conn-1",
        name: "My Leads",
        spec: validReportSpec,
      },
      "user-1",
      "rep-1",
    );

    assert.equal(created.id, "rep-1");
    assert.equal(created.ownerSubject, "user-1");
    assert.equal(created.name, "My Leads");
    assert.ok(created.createdAt);
    assert.ok(created.updatedAt);

    // Owner can get
    const fetched = await store.get("rep-1", "user-1");
    assert.ok(fetched);
    assert.equal(fetched.id, "rep-1");

    // Non-owner cannot get
    const forbidden = await store.get("rep-1", "user-2");
    assert.equal(forbidden, null);

    // List by connection
    const listConn = await store.listByConnection("conn-1", "user-1");
    assert.equal(listConn.length, 1);
    const listWrongConn = await store.listByConnection("conn-999", "user-1");
    assert.equal(listWrongConn.length, 0);

    // List by owner
    const listOwner = await store.listByOwner("user-1");
    assert.equal(listOwner.length, 1);
    const listWrongOwner = await store.listByOwner("user-2");
    assert.equal(listWrongOwner.length, 0);

    // Update
    const updated = await store.update("rep-1", "user-1", { name: "Renamed Report" });
    assert.ok(updated);
    assert.equal(updated.name, "Renamed Report");

    // Non-owner cannot update
    const forbiddenUpdate = await store.update("rep-1", "user-2", { name: "Hacked" });
    assert.equal(forbiddenUpdate, null);

    // Non-owner cannot delete
    const forbiddenDelete = await store.delete("rep-1", "user-2");
    assert.equal(forbiddenDelete, false);

    // Owner can delete
    const deleted = await store.delete("rep-1", "user-1");
    assert.equal(deleted, true);

    const postDelete = await store.get("rep-1", "user-1");
    assert.equal(postDelete, null);
  });

  // 2. POST /api/v1/reports validation
  test("POST /api/v1/reports rejects invalid body or missing connectionId", async () => {
    const { mStore, sStore, rStore } = await setupStores();

    const res1 = await handleCreateReport(null, userA, rStore, mStore, sStore);
    assert.equal(res1.status, 400);

    const res2 = await handleCreateReport({}, userA, rStore, mStore, sStore);
    assert.equal(res2.status, 400);
    assert.deepEqual(res2.body, { error: "VALIDATION_ERROR", message: "connectionId is required." });
  });

  test("POST /api/v1/reports rejects wrong connection ownership", async () => {
    const { mStore, sStore, rStore } = await setupStores();

    // Alice tries to save a report referencing Bob's connection
    const res = await handleCreateReport(
      {
        connectionId: "conn-bob-456",
        spec: validReportSpec,
      },
      userA,
      rStore,
      mStore,
      sStore,
    );

    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: "CONNECTION_NOT_FOUND", message: "Connection was not found." });
  });

  test("POST /api/v1/reports rejects malformed ReportSpec", async () => {
    const { mStore, sStore, rStore } = await setupStores();

    // Missing primaryEntityId
    const res1 = await handleCreateReport(
      {
        connectionId: "conn-alice-123",
        spec: { ...validReportSpec, primaryEntityId: "" },
      },
      userA,
      rStore,
      mStore,
      sStore,
    );
    assert.equal(res1.status, 400);

    // Invalid chartType
    const res2 = await handleCreateReport(
      {
        connectionId: "conn-alice-123",
        spec: { ...validReportSpec, chartType: "3d_scatter_plot" },
      },
      userA,
      rStore,
      mStore,
      sStore,
    );
    assert.equal(res2.status, 400);

    // Empty measures
    const res3 = await handleCreateReport(
      {
        connectionId: "conn-alice-123",
        spec: { ...validReportSpec, measures: [] },
      },
      userA,
      rStore,
      mStore,
      sStore,
    );
    assert.equal(res3.status, 400);

    // Invalid aggregation
    const res4 = await handleCreateReport(
      {
        connectionId: "conn-alice-123",
        spec: {
          ...validReportSpec,
          measures: [{ fieldId: "lead.id", aggregation: "magic_sum" }],
        },
      },
      userA,
      rStore,
      mStore,
      sStore,
    );
    assert.equal(res4.status, 400);

    // Invalid time grain
    const res5 = await handleCreateReport(
      {
        connectionId: "conn-alice-123",
        spec: {
          ...validReportSpec,
          timeDimension: { fieldId: "lead.created_at", grain: "decade" },
        },
      },
      userA,
      rStore,
      mStore,
      sStore,
    );
    assert.equal(res5.status, 400);
  });

  test("POST /api/v1/reports creates report and ensures no credentials leak", async () => {
    const { mStore, sStore, rStore } = await setupStores();

    const res = await handleCreateReport(
      {
        connectionId: "conn-alice-123",
        title: "Alice First Report",
        spec: validReportSpec,
      },
      userA,
      rStore,
      mStore,
      sStore,
    );

    assert.equal(res.status, 201);
    const body = res.body as any;
    assert.ok(body.id);
    assert.equal(body.ownerSubject, userA.subject);
    assert.equal(body.connectionId, "conn-alice-123");
    assert.equal(body.name, "Alice First Report");
    assert.equal(body.spec.primaryEntityId, "lead");
    assert.ok(body.createdAt);
    assert.ok(body.updatedAt);

    // Verify no secret references or passwords exist in stored record
    assert.equal(body.password, undefined);
    assert.equal(body.secretRef, undefined);
    assert.equal(body.token, undefined);
  });

  // 3. GET /api/v1/reports listing
  test("GET /api/v1/reports lists only caller's reports", async () => {
    const { mStore, sStore, rStore } = await setupStores();

    // Alice creates 2 reports
    await handleCreateReport(
      { connectionId: "conn-alice-123", title: "Report A1", spec: validReportSpec },
      userA,
      rStore,
      mStore,
      sStore,
    );
    await handleCreateReport(
      { connectionId: "conn-alice-123", title: "Report A2", spec: validReportSpec },
      userA,
      rStore,
      mStore,
      sStore,
    );

    // Bob creates 1 report
    await handleCreateReport(
      { connectionId: "conn-bob-456", title: "Report B1", spec: validReportSpec },
      userB,
      rStore,
      mStore,
      sStore,
    );

    // Alice lists with connectionId
    const resA = await handleListReports(
      new URLSearchParams("connectionId=conn-alice-123"),
      userA,
      rStore,
      mStore,
      sStore,
    );
    assert.equal(resA.status, 200);
    const bodyA = resA.body as any;
    assert.equal(bodyA.count, 2);
    assert.equal(bodyA.reports.length, 2);

    // Alice tries to list Bob's connectionId -> 404
    const resForbidden = await handleListReports(
      new URLSearchParams("connectionId=conn-bob-456"),
      userA,
      rStore,
      mStore,
      sStore,
    );
    assert.equal(resForbidden.status, 404);

    // Bob lists his reports
    const resB = await handleListReports(
      new URLSearchParams("connectionId=conn-bob-456"),
      userB,
      rStore,
      mStore,
      sStore,
    );
    assert.equal(resB.status, 200);
    const bodyB = resB.body as any;
    assert.equal(bodyB.count, 1);
    assert.equal(bodyB.reports[0].name, "Report B1");
  });

  // 4. GET /api/v1/reports/:id
  test("GET /api/v1/reports/:id strictly defends against ID guessing across users", async () => {
    const { mStore, sStore, rStore } = await setupStores();

    const createdRes = await handleCreateReport(
      { connectionId: "conn-alice-123", title: "Secret Alice Report", spec: validReportSpec },
      userA,
      rStore,
      mStore,
      sStore,
    );
    const aliceReportId = (createdRes.body as any).id;

    // Alice retrieves her own report
    const resAlice = await handleGetReport(aliceReportId, userA, rStore);
    assert.equal(resAlice.status, 200);
    assert.equal((resAlice.body as any).id, aliceReportId);

    // Bob tries to access Alice's report by guessing the exact ID
    const resBob = await handleGetReport(aliceReportId, userB, rStore);
    assert.equal(resBob.status, 404);
    assert.deepEqual(resBob.body, { error: "REPORT_NOT_FOUND", message: "Report was not found." });

    // Non-existent report
    const resNonExistent = await handleGetReport("does-not-exist", userA, rStore);
    assert.equal(resNonExistent.status, 404);
  });

  // 5. PUT /api/v1/reports/:id
  test("PUT /api/v1/reports/:id updates report for owner and rejects unauthorized user", async () => {
    const { mStore, sStore, rStore } = await setupStores();

    const createdRes = await handleCreateReport(
      { connectionId: "conn-alice-123", title: "Initial Title", spec: validReportSpec },
      userA,
      rStore,
      mStore,
      sStore,
    );
    const reportId = (createdRes.body as any).id;

    // Bob attempts to update Alice's report -> 404
    const resBob = await handleUpdateReport(
      reportId,
      { title: "Bob's Hijacked Title" },
      userB,
      rStore,
    );
    assert.equal(resBob.status, 404);

    // Alice updates title
    const resAlice = await handleUpdateReport(
      reportId,
      { title: "Updated Title" },
      userA,
      rStore,
    );
    assert.equal(resAlice.status, 200);
    assert.equal((resAlice.body as any).name, "Updated Title");

    // Alice updates spec
    const updatedSpec: ReportSpec = {
      ...validReportSpec,
      chartType: "pie",
    };
    const resSpecUpdate = await handleUpdateReport(
      reportId,
      { spec: updatedSpec },
      userA,
      rStore,
    );
    assert.equal(resSpecUpdate.status, 200);
    assert.equal((resSpecUpdate.body as any).spec.chartType, "pie");

    // Alice tries to update with malformed spec -> 400
    const resMalformed = await handleUpdateReport(
      reportId,
      { spec: { ...validReportSpec, chartType: "invalid_chart" } },
      userA,
      rStore,
    );
    assert.equal(resMalformed.status, 400);
  });

  // 6. DELETE /api/v1/reports/:id
  test("DELETE /api/v1/reports/:id deletes report for owner and blocks others", async () => {
    const { mStore, sStore, rStore } = await setupStores();

    const createdRes = await handleCreateReport(
      { connectionId: "conn-alice-123", title: "To Be Deleted", spec: validReportSpec },
      userA,
      rStore,
      mStore,
      sStore,
    );
    const reportId = (createdRes.body as any).id;

    // Bob tries to delete Alice's report -> 404
    const resBob = await handleDeleteReport(reportId, userB, rStore);
    assert.equal(resBob.status, 404);

    // Alice deletes her report -> 200
    const resAlice = await handleDeleteReport(reportId, userA, rStore);
    assert.equal(resAlice.status, 200);
    assert.deepEqual(resAlice.body, { ok: true, message: "Report deleted successfully." });

    // Subsequent retrieval returns 404
    const resCheck = await handleGetReport(reportId, userA, rStore);
    assert.equal(resCheck.status, 404);
  });
});
