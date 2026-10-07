import { Firestore } from "@google-cloud/firestore";

export type StoredConnectionMetadata = {
  id: string;
  ownerSubject: string;
  name: string;
  host: string;
  port: number;
  database: string;
  username: string;
  ssl: boolean;
  secretRef: string;
  createdAt: string;
  updatedAt: string;
};

export type CreateConnectionMetadataInput = Omit<
  StoredConnectionMetadata,
  "id" | "secretRef" | "createdAt" | "updatedAt"
>;

export type CreateConnectionInput = CreateConnectionMetadataInput & { password: string };

export interface ConnectionMetadataStore {
  create(
    input: CreateConnectionMetadataInput,
    secretRef: string,
    id?: string,
  ): Promise<StoredConnectionMetadata>;

  get(id: string, ownerSubject: string): Promise<StoredConnectionMetadata | null>;

  listByOwner(ownerSubject: string): Promise<StoredConnectionMetadata[]>;

  delete(id: string, ownerSubject: string): Promise<boolean>;
}

export class InMemoryConnectionMetadataStore implements ConnectionMetadataStore {
  private readonly records = new Map<string, StoredConnectionMetadata>();

  async create(
    input: CreateConnectionMetadataInput,
    secretRef: string,
    id: string = crypto.randomUUID(),
  ): Promise<StoredConnectionMetadata> {
    const now = new Date().toISOString();
    const record: StoredConnectionMetadata = {
      id,
      ...input,
      secretRef,
      createdAt: now,
      updatedAt: now,
    };
    this.records.set(record.id, record);
    return record;
  }

  async get(id: string, ownerSubject: string): Promise<StoredConnectionMetadata | null> {
    const record = this.records.get(id);
    return record?.ownerSubject === ownerSubject ? record : null;
  }

  async listByOwner(ownerSubject: string): Promise<StoredConnectionMetadata[]> {
    return Array.from(this.records.values()).filter(
      (record) => record.ownerSubject === ownerSubject,
    );
  }

  async delete(id: string, ownerSubject: string): Promise<boolean> {
    const record = this.records.get(id);
    if (!record || record.ownerSubject !== ownerSubject) return false;
    this.records.delete(id);
    return true;
  }
}

export class FirestoreConnectionMetadataStore implements ConnectionMetadataStore {
  private readonly collection = new Firestore().collection("connections");

  async create(
    input: CreateConnectionMetadataInput,
    secretRef: string,
    id: string = crypto.randomUUID(),
  ): Promise<StoredConnectionMetadata> {
    const now = new Date().toISOString();
    const record: StoredConnectionMetadata = {
      id,
      ...input,
      secretRef,
      createdAt: now,
      updatedAt: now,
    };
    await this.collection.doc(id).create(record);
    return record;
  }

  async get(id: string, ownerSubject: string): Promise<StoredConnectionMetadata | null> {
    const snapshot = await this.collection.doc(id).get();
    if (!snapshot.exists) return null;
    const data = snapshot.data() as StoredConnectionMetadata;
    return data.ownerSubject === ownerSubject ? data : null;
  }

  async listByOwner(ownerSubject: string): Promise<StoredConnectionMetadata[]> {
    const snapshot = await this.collection.where("ownerSubject", "==", ownerSubject).get();
    return snapshot.docs.map((doc) => doc.data() as StoredConnectionMetadata);
  }

  async delete(id: string, ownerSubject: string): Promise<boolean> {
    const record = await this.get(id, ownerSubject);
    if (!record) return false;
    await this.collection.doc(id).delete();
    return true;
  }
}
