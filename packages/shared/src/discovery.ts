export type ConnectorType = "postgresql";

export type EntityKind = "table" | "view" | "materialized_view" | "foreign_table";

export type Cardinality =
  | "many-to-one"
  | "one-to-one"
  | "one-to-many"
  | "many-to-many"
  | "unknown";

export type FieldSensitivity = "none" | "identifier" | "credential" | "pii_candidate";

export type DisplayConfidence = "exact" | "inferred";

export type FieldInfo = {
  id: string; // e.g. "public.leads.first_name"
  schema: string;
  table: string;
  column: string;
  label: string;
  dataType: string;
  nullable: boolean;
  ordinal: number;
  isPrimaryKey: boolean;
  isForeignKey: boolean;
  defaultValue?: string | null;
  comment?: string | null;
  sensitivity: FieldSensitivity;
  semanticCategory?: string;
  displayConfidence?: DisplayConfidence;
};

export type RelationshipEndpoint = {
  schema: string;
  table: string;
  columns: string[];
};

export type RelationshipColumnPair = {
  fromColumn: string;
  toColumn: string;
};

export type RelationshipInfo = {
  id: string; // e.g. "public.call_logs.contact_id->public.contacts.id"
  constraintName: string;
  from: RelationshipEndpoint;
  to: RelationshipEndpoint;
  columnPairs: RelationshipColumnPair[];
  cardinality: Cardinality;
  autoJoinEligible: boolean;
};

export type EntityInfo = {
  schema: string;
  name: string;
  label: string;
  kind: EntityKind;
  comment?: string | null;
  primaryKey: string[];
  fields: FieldInfo[];
  relationships: RelationshipInfo[];
};

export type SchemaInfo = {
  name: string;
  tables: EntityInfo[];
  views: EntityInfo[];
};

export type SchemaCatalog = {
  connectorType: ConnectorType;
  schemaVersion: "1.0.0";
  discoveredAt: string; // ISO 8601
  database: string;
  serverVersion: string;
  schemas: SchemaInfo[];
};

export type CatalogDiscoveryOptions = {
  schemaPattern?: string;
  includedSchemas?: string[];
  timeoutMs?: number;
};
