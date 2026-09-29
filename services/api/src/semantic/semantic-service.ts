import type { CatalogDiscoveryOptions } from "../../../../packages/shared/src/discovery.js";
import type { SemanticCatalog } from "../../../../packages/shared/src/semantic.js";
import type { ConnectionMetadataStore } from "../connection-store.js";
import type { SecretStore } from "../secret-store.js";
import type { PostgresConnectionInput } from "../connection.js";
import {
  discoverCatalog,
  discoverCatalogFromConnection,
} from "../discovery/discovery-service.js";
import { KylasSemanticCatalogBuilder } from "./kylas-catalog-builder.js";

export type DiscoverSemanticCatalogResult =
  | { ok: true; catalog: SemanticCatalog }
  | {
      ok: false;
      status: 400 | 404 | 503;
      error: string;
      message: string;
    };

/**
 * Builds a Kylas CRM semantic catalog from an introspected SchemaCatalog.
 */
export function buildKylasSemanticCatalog(
  schemaCatalog: Parameters<typeof KylasSemanticCatalogBuilder.build>[0],
): SemanticCatalog {
  return KylasSemanticCatalogBuilder.build(schemaCatalog);
}

/**
 * Discovers the semantic catalog using raw PostgreSQL connection input.
 */
export async function discoverSemanticCatalogFromConnection(
  connection: PostgresConnectionInput,
  options: CatalogDiscoveryOptions = {},
): Promise<DiscoverSemanticCatalogResult> {
  const result = await discoverCatalogFromConnection(connection, options);
  if (!result.ok) {
    return result;
  }

  const semanticCatalog = KylasSemanticCatalogBuilder.build(result.catalog);
  return { ok: true, catalog: semanticCatalog };
}

/**
 * Resolves a stored connection and returns the Kylas CRM semantic catalog.
 */
export async function discoverSemanticCatalog(
  connectionId: string,
  ownerSubject: string,
  metadataStore: ConnectionMetadataStore,
  secretStore: SecretStore,
  options: CatalogDiscoveryOptions = {},
): Promise<DiscoverSemanticCatalogResult> {
  const result = await discoverCatalog(
    connectionId,
    ownerSubject,
    metadataStore,
    secretStore,
    options,
  );
  if (!result.ok) {
    return result;
  }

  const semanticCatalog = KylasSemanticCatalogBuilder.build(result.catalog);
  return { ok: true, catalog: semanticCatalog };
}
