import type { ReportDefinition } from "../../../../packages/shared/src/reporting.js";
import type {
  ReportTemplate,
  ReportTemplateField,
  SemanticCatalog,
  SemanticEntity,
  SemanticRelationshipPath,
} from "../../../../packages/shared/src/semantic.js";

export type CanonicalPresetField = {
  canonicalId: string;
  displayName: string;
  targetEntityId: string; // canonical entity identifier: "lead" | "user" | "pipeline" | "pipeline_stage" | "deal"
  fieldName: string; // standard column name: "id", "created_at", "first_name", etc.
  fieldAliases?: string[]; // optional standard semantic alias variations (e.g. ["zipcode", "postal_code"])
  relationshipRole?: "owner" | "pipeline" | "stage" | "conversion";
  required: boolean;
};

export type CanonicalPresetTemplate = {
  id: string;
  name: string;
  description: string;
  primaryEntityId: string;
  fields: CanonicalPresetField[];
};

export const CANONICAL_AMURA_17_LEADS_PRESET: CanonicalPresetTemplate = {
  id: "template_amura_17_leads",
  name: "Amura Leads Performance Report",
  description: "Verified 17-column standard marketing performance report template.",
  primaryEntityId: "lead",
  fields: [
    { canonicalId: "lead.id", displayName: "Lead ID", targetEntityId: "lead", fieldName: "id", required: true },
    { canonicalId: "lead.created_at", displayName: "Created At", targetEntityId: "lead", fieldName: "created_at", required: true },
    { canonicalId: "lead.first_name", displayName: "First Name", targetEntityId: "lead", fieldName: "first_name", required: true },
    { canonicalId: "lead.last_name", displayName: "Last Name", targetEntityId: "lead", fieldName: "last_name", required: true },
    { canonicalId: "lead.phone_numbers", displayName: "Phone Numbers", targetEntityId: "lead", fieldName: "phone_numbers", required: true },
    { canonicalId: "lead.emails", displayName: "Emails", targetEntityId: "lead", fieldName: "emails", required: true },
    { canonicalId: "lead.city", displayName: "City", targetEntityId: "lead", fieldName: "city", required: true },
    { canonicalId: "lead.state", displayName: "State", targetEntityId: "lead", fieldName: "state", required: true },
    { canonicalId: "lead.source_name", displayName: "Lead Source", targetEntityId: "lead", fieldName: "source_name", required: true },
    { canonicalId: "lead.medium_name", displayName: "Lead Medium", targetEntityId: "lead", fieldName: "medium_name", required: true },
    { canonicalId: "lead.campaign_name", displayName: "Campaign Name", targetEntityId: "lead", fieldName: "campaign_name", required: true },
    { canonicalId: "lead.sub_source", displayName: "Sub Source", targetEntityId: "lead", fieldName: "sub_source", required: true },
    {
      canonicalId: "user.first_name",
      displayName: "Owner First Name",
      targetEntityId: "user",
      fieldName: "first_name",
      relationshipRole: "owner",
      required: true,
    },
    {
      canonicalId: "user.last_name",
      displayName: "Owner Last Name",
      targetEntityId: "user",
      fieldName: "last_name",
      relationshipRole: "owner",
      required: true,
    },
    {
      canonicalId: "pipeline.name",
      displayName: "Pipeline Name",
      targetEntityId: "pipeline",
      fieldName: "name",
      relationshipRole: "pipeline",
      required: true,
    },
    {
      canonicalId: "pipeline_stage.name",
      displayName: "Pipeline Stage Name",
      targetEntityId: "pipeline_stage",
      fieldName: "name",
      relationshipRole: "stage",
      required: true,
    },
    {
      canonicalId: "deal.name",
      displayName: "Converted Deal Name",
      targetEntityId: "deal",
      fieldName: "name",
      relationshipRole: "conversion",
      required: true,
    },
  ],
};

/**
 * Finds an entity in the semantic catalog matching either canonical id or physical table name.
 */
function findEntityInCatalog(catalog: SemanticCatalog, entityIdOrTable: string): SemanticEntity | undefined {
  const lower = entityIdOrTable.toLowerCase();
  return catalog.entities.find((e) => {
    return (
      e.id.toLowerCase() === lower ||
      e.physicalSource.table.toLowerCase() === lower ||
      e.physicalSource.table.toLowerCase() === `${lower}s`
    );
  });
}

/**
 * Resolves the appropriate relationship path from root entity to target entity
 * matching the canonical relationship role.
 */
function findRelationshipPath(
  rootEntity: SemanticEntity,
  targetEntity: SemanticEntity,
  role?: "owner" | "pipeline" | "stage" | "conversion",
): SemanticRelationshipPath | undefined {
  if (role === "conversion") {
    // Lead to Deal conversion relationship
    return rootEntity.relationships.find(
      (r) =>
        r.id === "lead->deal_via_conversion" ||
        (r.toEntityId === targetEntity.id &&
          r.steps.some((s) => s.fromTable.includes("conversion") || s.toTable.includes("conversion"))),
    );
  }

  // Find relationships to the target entity
  const matchingPaths = rootEntity.relationships.filter((r) => r.toEntityId === targetEntity.id);
  if (matchingPaths.length === 0) return undefined;
  if (matchingPaths.length === 1 && !role) return matchingPaths[0];

  if (role === "owner") {
    // Prefer relationship joined on owner_id or named Owner
    return (
      matchingPaths.find((r) => r.steps.some((s) => s.fromColumn.includes("owner"))) ??
      matchingPaths.find((r) => r.id === `${rootEntity.id}->${targetEntity.id}`) ??
      matchingPaths[0]
    );
  }

  if (role === "pipeline") {
    return (
      matchingPaths.find((r) => r.steps.some((s) => s.fromColumn.includes("pipeline"))) ??
      matchingPaths.find((r) => r.id === `${rootEntity.id}->${targetEntity.id}`) ??
      matchingPaths[0]
    );
  }

  if (role === "stage") {
    return (
      matchingPaths.find((r) => r.steps.some((s) => s.fromColumn.includes("stage"))) ??
      matchingPaths.find((r) => r.id === `${rootEntity.id}->${targetEntity.id}`) ??
      matchingPaths[0]
    );
  }

  return matchingPaths[0];
}

/**
 * Dynamically resolves a canonical preset template against the CURRENT SemanticCatalog.
 *
 * If all required fields and relationship paths exist:
 *   - returns a ReportTemplate with compatible = true and resolved fields referencing actual catalog IDs.
 * If any required field is missing in the database:
 *   - returns a ReportTemplate with compatible = false, listing the exact missing fields without fabricating data.
 */
export function resolvePresetTemplate(
  preset: CanonicalPresetTemplate,
  catalog: SemanticCatalog,
): ReportTemplate {
  const rootEntity = findEntityInCatalog(catalog, preset.primaryEntityId);
  if (!rootEntity) {
    return {
      id: preset.id,
      name: preset.name,
      description: preset.description,
      primaryEntityId: preset.primaryEntityId,
      fields: [],
      compatible: false,
      missingFields: [`root entity '${preset.primaryEntityId}'`],
      incompatibilityReason: `Root entity '${preset.primaryEntityId}' does not exist in this database.`,
    };
  }

  const resolvedFields: ReportTemplateField[] = [];
  const missingFields: string[] = [];

  for (const fieldSpec of preset.fields) {
    const isRoot = fieldSpec.targetEntityId === preset.primaryEntityId || fieldSpec.targetEntityId === rootEntity.id;

    if (isRoot) {
      // Look up field on root entity
      const foundField = rootEntity.fields.find((f) => {
        if (f.id === fieldSpec.canonicalId) return true;
        if (f.name === fieldSpec.fieldName) return true;
        if (fieldSpec.fieldAliases?.includes(f.name)) return true;
        return false;
      });

      if (foundField) {
        resolvedFields.push({
          fieldId: foundField.id,
          displayName: fieldSpec.displayName,
          entityId: rootEntity.id,
          canonicalId: fieldSpec.canonicalId,
        });
      } else if (fieldSpec.required) {
        missingFields.push(fieldSpec.canonicalId);
      }
    } else {
      // Look up field on related entity
      const targetEntity = findEntityInCatalog(catalog, fieldSpec.targetEntityId);
      if (!targetEntity) {
        if (fieldSpec.required) missingFields.push(fieldSpec.canonicalId);
        continue;
      }

      const relPath = findRelationshipPath(rootEntity, targetEntity, fieldSpec.relationshipRole);
      if (!relPath) {
        if (fieldSpec.required) missingFields.push(`${fieldSpec.canonicalId} (missing relationship path)`);
        continue;
      }

      const foundTargetField = targetEntity.fields.find((f) => {
        if (f.id === fieldSpec.canonicalId) return true;
        if (f.name === fieldSpec.fieldName) return true;
        if (f.id === `${targetEntity.id}.${fieldSpec.fieldName}`) return true;
        if (fieldSpec.fieldAliases?.includes(f.name)) return true;
        return false;
      });

      if (foundTargetField) {
        resolvedFields.push({
          fieldId: foundTargetField.id,
          displayName: fieldSpec.displayName,
          entityId: targetEntity.id,
          relationshipPathId: relPath.id,
          canonicalId: fieldSpec.canonicalId,
        });
      } else if (fieldSpec.required) {
        missingFields.push(fieldSpec.canonicalId);
      }
    }
  }

  const isCompatible = missingFields.length === 0;

  return {
    id: preset.id,
    name: preset.name,
    description: preset.description,
    primaryEntityId: rootEntity.id,
    fields: resolvedFields,
    compatible: isCompatible,
    missingFields: isCompatible ? undefined : missingFields,
    incompatibilityReason: isCompatible
      ? undefined
      : `Missing required semantic field(s): ${missingFields.join(", ")}`,
  };
}

/**
 * Builds an executable ReportDefinition from a resolved ReportTemplate.
 * Throws a clean descriptive error if the template is incompatible with the connection.
 */
export function buildReportDefinitionFromPreset(
  template: ReportTemplate,
  options?: { limit?: number; offset?: number },
): ReportDefinition {
  if (template.compatible === false) {
    const missing = (template.missingFields ?? []).join(", ");
    throw new Error(
      `Preset report '${template.name}' (${template.id}) is incompatible with this connection: missing field(s) [${missing}].`,
    );
  }

  return {
    id: `report_${template.id}`,
    name: template.name,
    version: "1.0.0",
    rootEntityId: template.primaryEntityId,
    selectedFields: template.fields.map((f) => ({
      fieldId: f.fieldId,
      alias: f.displayName,
      relationshipPathId: f.relationshipPathId,
    })),
    ...(options?.limit !== undefined ? { limit: options.limit } : {}),
    ...(options?.offset !== undefined ? { offset: options.offset } : {}),
  };
}
