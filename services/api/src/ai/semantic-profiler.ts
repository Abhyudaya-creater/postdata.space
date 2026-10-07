import type {
  EntityProfile,
  ProfileDimension,
  ProfileMeasure,
  ProfileRelationship,
  ProfileTimeField,
  SemanticProfile,
} from "../../../../packages/shared/src/ai.js";
import type { SemanticCatalog, SemanticEntity } from "../../../../packages/shared/src/semantic.js";

/**
 * Builds a compact, sanitized, deterministic SemanticProfile from a SemanticCatalog.
 *
 * Security & Sanitization:
 * - Excludes all credentials and PII candidate fields.
 * - Never includes database connection strings, passwords, or raw secrets.
 * - Sorts entities, dimensions, measures, time fields, and relationships deterministically.
 */
export function buildSemanticProfile(catalog: SemanticCatalog): SemanticProfile {
  const entityProfiles: EntityProfile[] = [];

  // Deterministically sort entities by ID
  const sortedEntities = [...catalog.entities].sort((a, b) => a.id.localeCompare(b.id));

  for (const entity of sortedEntities) {
    const dimensions: ProfileDimension[] = [];
    const measures: ProfileMeasure[] = [];
    const timeFields: ProfileTimeField[] = [];

    // Filter and classify fields
    for (const field of entity.fields) {
      // Security: Exclude credentials and PII candidate fields from the AI profile
      if (field.sensitivity === "credential" || field.sensitivity === "pii_candidate") {
        continue;
      }

      // Time fields
      if (field.semanticType === "datetime" || field.semanticType === "date") {
        timeFields.push({
          id: field.id,
          name: field.name,
          label: field.displayName,
        });
        continue;
      }

      // Numeric / Currency measures
      if (field.semanticType === "number" || field.semanticType === "currency") {
        measures.push({
          id: field.id,
          name: field.name,
          label: field.displayName,
          semanticType: field.semanticType,
        });
        continue;
      }

      // Grouping dimensions: text, picklist, boolean
      if (
        field.semanticType === "picklist" ||
        field.semanticType === "text" ||
        field.semanticType === "boolean"
      ) {
        // Skip surrogate primary keys or foreign key IDs if paired with a name
        if (field.picklistPair && field.name === field.picklistPair.idColumn) {
          continue;
        }

        dimensions.push({
          id: field.id,
          name: field.name,
          label: field.displayName,
          semanticType: field.semanticType,
        });
      }
    }

    // Sort fields deterministically
    dimensions.sort((a, b) => a.id.localeCompare(b.id));
    measures.sort((a, b) => a.id.localeCompare(b.id));
    timeFields.sort((a, b) => a.id.localeCompare(b.id));

    // Collect valid relationships
    const relationships: ProfileRelationship[] = (entity.relationships || [])
      .map((rel) => ({
        pathId: rel.id,
        toEntityId: rel.toEntityId,
        label: rel.displayName,
      }))
      .sort((a, b) => a.pathId.localeCompare(b.pathId));

    entityProfiles.push({
      entityId: entity.id,
      label: entity.displayName,
      category: entity.category,
      dimensions,
      measures,
      timeFields,
      relationships,
    });
  }

  return {
    database: catalog.database,
    entities: entityProfiles,
  };
}
