export type StoredConnectionMetadata = {
  id: string;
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

export type CreateConnectionInput = Omit<
  StoredConnectionMetadata,
  "id" | "secretRef" | "createdAt" | "updatedAt"
> & {
  password: string;
};

export interface ConnectionMetadataStore {
  create(
    input: Omit<CreateConnectionInput, "password">,
    secretRef: string,
    id?: string,
  ): Promise<StoredConnectionMetadata>;

  get(id: string): Promise<StoredConnectionMetadata | null>;
}

export class InMemoryConnectionMetadataStore implements ConnectionMetadataStore {
  private readonly records = new Map<string, StoredConnectionMetadata>();

  async create(
    input: Omit<CreateConnectionInput, "password">,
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

  async get(id: string): Promise<StoredConnectionMetadata | null> {
    return this.records.get(id) ?? null;
  }
}
