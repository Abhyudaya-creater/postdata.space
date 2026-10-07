import type { Cardinality, FieldSensitivity } from "./discovery.js";

export type SemanticType =
  | "identifier"
  | "text"
  | "number"
  | "currency"
  | "datetime"
  | "date"
  | "boolean"
  | "picklist"
  | "email"
  | "phone"
  | "url"
  | "unknown";

export type MappingConfidence = "verified" | "inferred" | "ambiguous";

export type EntityCategory = "core" | "activity" | "pipeline" | "conversion" | "auxiliary";

export type PicklistPair = {
  idColumn: string;
  nameColumn: string;
};

export type SemanticField = {
  id: string; // e.g. "lead.created_at", "deal.estimated_value"
  entityId: string; // e.g. "lead"
  name: string; // column name
  displayName: string;
  description?: string | undefined;
  physicalSource: {
    schema: string;
    table: string;
    column: string;
  };
  dataType: string;
  semanticType: SemanticType;
  nullable: boolean;
  sensitivity: FieldSensitivity;
  confidence: MappingConfidence;
  ambiguityDetails?: string | undefined;
  isCustom: boolean;
  isDefaultVisible: boolean;
  picklistPair?: PicklistPair | undefined;
};

export type SemanticRelationshipStep = {
  fromTable: string;
  fromColumn: string;
  toTable: string;
  toColumn: string;
};

export type SemanticRelationshipPath = {
  id: string; // e.g. "lead->owner", "lead->deal_via_conversion"
  fromEntityId: string;
  toEntityId: string;
  displayName: string;
  joinType: "left" | "inner";
  cardinality: Cardinality;
  confidence: MappingConfidence;
  steps: SemanticRelationshipStep[];
};

export type SemanticEntity = {
  id: string; // e.g. "lead", "deal", "contact", "company", "user", "pipeline", "pipeline_stage", "product", "quotation", "call_log", "meeting", "task", "lead_deal_conversion"
  displayName: string;
  description?: string | undefined;
  category: EntityCategory;
  physicalSource: {
    schema: string;
    table: string;
  };
  primaryKeyFieldId: string;
  confidence: MappingConfidence;
  fields: SemanticField[];
  relationships: SemanticRelationshipPath[];
};

export type ReportTemplateField = {
  fieldId: string;
  displayName: string;
  entityId: string;
  relationshipPathId?: string | undefined;
  canonicalId?: string | undefined;
};

export type ReportTemplate = {
  id: string;
  name: string;
  description: string;
  primaryEntityId: string;
  fields: ReportTemplateField[];
  compatible?: boolean | undefined;
  missingFields?: string[] | undefined;
  incompatibilityReason?: string | undefined;
};

export type SemanticCatalog = {
  catalogVersion: "1.0.0";
  generatedAt: string; // ISO 8601
  database: string;
  sourceConnector: "postgresql";
  adapter: "kylas-crm" | "generic-postgresql" | (string & {});
  entities: SemanticEntity[];
  templates: ReportTemplate[];
};
