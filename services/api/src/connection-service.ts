import { buildSecretReference, type SecretStore } from "./secret-store.js";
import type {
  CreateConnectionMetadataInput,
  ConnectionMetadataStore,
  StoredConnectionMetadata,
} from "./connection-store.js";
import { validatePostgresConnection, type PostgresConnectionInput } from "./connection.js";
import { testPostgresConnection } from "./postgres.js";

export type CreateConnectionResult =
  | { ok: true; connection: StoredConnectionMetadata }
  | { ok: false; status: 400 | 503; error: string; details?: string[] };

export async function createConnection(
  input: unknown,
  ownerSubject: string,
  metadataStore: ConnectionMetadataStore,
  secretStore: SecretStore,
): Promise<CreateConnectionResult> {
  const validation = validatePostgresConnection(input);
  if (!validation.valid) {
    return { ok: false, status: 400, error: "VALIDATION_ERROR", details: validation.errors };
  }

  const connectionInput = validation.value;
  const connectionId = crypto.randomUUID();
  const secretRef = buildSecretReference(connectionId);

  const testResult = await testPostgresConnection(connectionInput);
  if (!testResult.ok) return { ok: false, status: 503, error: testResult.code };

  await secretStore.put(secretRef, connectionInput.password);

  const metadataInput: CreateConnectionMetadataInput = {
    ownerSubject,
    name: `${connectionInput.host}/${connectionInput.database}`,
    host: connectionInput.host,
    port: connectionInput.port,
    database: connectionInput.database,
    username: connectionInput.username,
    ssl: connectionInput.ssl,
  };

  const metadata = await metadataStore.create(metadataInput, secretRef, connectionId);
  return { ok: true, connection: metadata };
}

export async function resolveStoredConnection(
  connectionId: string,
  ownerSubject: string,
  metadataStore: ConnectionMetadataStore,
  secretStore: SecretStore,
): Promise<PostgresConnectionInput | null> {
  const metadata = await metadataStore.get(connectionId, ownerSubject);
  if (!metadata) return null;

  const password = await secretStore.get(metadata.secretRef);
  return {
    host: metadata.host,
    port: metadata.port,
    database: metadata.database,
    username: metadata.username,
    password,
    ssl: metadata.ssl,
  };
}
