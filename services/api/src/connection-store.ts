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
}

export class InMemoryConnectionMetadataStore implements ConnectionMetadataStore {
  private readonly records = new Map<string, StoredConnectionMetadata>();

  async create(
    input: CreateConnectionMetadataInput,
    secretRef: string,
    id = crypto.randomUUID(),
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
}

export class FirestoreConnectionMetadataStore implements ConnectionMetadataStore {
  private readonly collection = new Firestore().collection("connections");

  async create(
    input: CreateConnectionMetadataInput,
    secretRef: string,
    id = crypto.randomUUID(),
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
}
