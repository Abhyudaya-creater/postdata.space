import { Firestore } from "@google-cloud/firestore";
import type {
  CreateStoredReportInput,
  StoredReport,
  UpdateStoredReportInput,
} from "../../../../packages/shared/src/reporting.js";

export interface ReportStore {
  create(
    input: CreateStoredReportInput,
    ownerSubject: string,
    id?: string,
  ): Promise<StoredReport>;

  get(id: string, ownerSubject: string): Promise<StoredReport | null>;

  listByConnection(
    connectionId: string,
    ownerSubject: string,
  ): Promise<StoredReport[]>;

  listByOwner(ownerSubject: string): Promise<StoredReport[]>;

  update(
    id: string,
    ownerSubject: string,
    input: UpdateStoredReportInput,
  ): Promise<StoredReport | null>;

  delete(id: string, ownerSubject: string): Promise<boolean>;
}

export class InMemoryReportStore implements ReportStore {
  private readonly records = new Map<string, StoredReport>();

  async create(
    input: CreateStoredReportInput,
    ownerSubject: string,
    id: string = crypto.randomUUID(),
  ): Promise<StoredReport> {
    const now = new Date().toISOString();
    const record: StoredReport = {
      id,
      ownerSubject,
      connectionId: input.connectionId,
      name: input.name,
      spec: input.spec,
      createdAt: now,
      updatedAt: now,
    };
    this.records.set(record.id, record);
    return record;
  }

  async get(id: string, ownerSubject: string): Promise<StoredReport | null> {
    const record = this.records.get(id);
    return record && record.ownerSubject === ownerSubject ? record : null;
  }

  async listByConnection(
    connectionId: string,
    ownerSubject: string,
  ): Promise<StoredReport[]> {
    return Array.from(this.records.values())
      .filter((r) => r.ownerSubject === ownerSubject && r.connectionId === connectionId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async listByOwner(ownerSubject: string): Promise<StoredReport[]> {
    return Array.from(this.records.values())
      .filter((r) => r.ownerSubject === ownerSubject)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async update(
    id: string,
    ownerSubject: string,
    input: UpdateStoredReportInput,
  ): Promise<StoredReport | null> {
    const existing = await this.get(id, ownerSubject);
    if (!existing) return null;

    const updated: StoredReport = {
      ...existing,
      ...(input.name ? { name: input.name } : {}),
      ...(input.spec ? { spec: input.spec } : {}),
      updatedAt: new Date().toISOString(),
    };
    this.records.set(id, updated);
    return updated;
  }

  async delete(id: string, ownerSubject: string): Promise<boolean> {
    const record = await this.get(id, ownerSubject);
    if (!record) return false;
    this.records.delete(id);
    return true;
  }
}

export class FirestoreReportStore implements ReportStore {
  private readonly collection: FirebaseFirestore.CollectionReference;

  constructor(projectId?: string) {
    const firestore = projectId ? new Firestore({ projectId }) : new Firestore();
    this.collection = firestore.collection("reports");
  }

  async create(
    input: CreateStoredReportInput,
    ownerSubject: string,
    id: string = crypto.randomUUID(),
  ): Promise<StoredReport> {
    const now = new Date().toISOString();
    const record: StoredReport = {
      id,
      ownerSubject,
      connectionId: input.connectionId,
      name: input.name,
      spec: input.spec,
      createdAt: now,
      updatedAt: now,
    };
    await this.collection.doc(id).create(record);
    return record;
  }

  async get(id: string, ownerSubject: string): Promise<StoredReport | null> {
    const snapshot = await this.collection.doc(id).get();
    if (!snapshot.exists) return null;
    const data = snapshot.data() as StoredReport;
    return data.ownerSubject === ownerSubject ? data : null;
  }

  async listByConnection(
    connectionId: string,
    ownerSubject: string,
  ): Promise<StoredReport[]> {
    const snapshot = await this.collection
      .where("ownerSubject", "==", ownerSubject)
      .where("connectionId", "==", connectionId)
      .get();
    const reports = snapshot.docs.map((doc) => doc.data() as StoredReport);
    return reports.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async listByOwner(ownerSubject: string): Promise<StoredReport[]> {
    const snapshot = await this.collection.where("ownerSubject", "==", ownerSubject).get();
    const reports = snapshot.docs.map((doc) => doc.data() as StoredReport);
    return reports.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async update(
    id: string,
    ownerSubject: string,
    input: UpdateStoredReportInput,
  ): Promise<StoredReport | null> {
    const existing = await this.get(id, ownerSubject);
    if (!existing) return null;

    const updated: StoredReport = {
      ...existing,
      ...(input.name ? { name: input.name } : {}),
      ...(input.spec ? { spec: input.spec } : {}),
      updatedAt: new Date().toISOString(),
    };
    await this.collection.doc(id).set(updated, { merge: true });
    return updated;
  }

  async delete(id: string, ownerSubject: string): Promise<boolean> {
    const record = await this.get(id, ownerSubject);
    if (!record) return false;
    await this.collection.doc(id).delete();
    return true;
  }
}
