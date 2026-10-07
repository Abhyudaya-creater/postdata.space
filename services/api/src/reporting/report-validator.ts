import type {
  ReportDefinition,
  ReportFilter,
  ReportFilterOperator,
  ReportSelectedField,
  ReportSort,
} from "../../../../packages/shared/src/reporting.js";
import type {
  SemanticCatalog,
  SemanticEntity,
  SemanticField,
  SemanticRelationshipPath,
} from "../../../../packages/shared/src/semantic.js";

import { resolveRelationshipPath } from "../../../../packages/shared/src/report-builder.js";

const DEFAULT_LIMIT = 1_000;
const MAX_LIMIT = 10_000;

import type { MeasureAggregation, TimeGrain } from "../../../../packages/shared/src/ai.js";

export type ValidationError = {
  code: string;
  message: string;
  field?: string | undefined;
};

export type ResolvedField = {
  fieldId: string;
  alias?: string | undefined;
  displayName: string;
  entity: SemanticEntity;
  field: SemanticField;
  relationshipPath?: SemanticRelationshipPath | undefined;
  aggregation?: MeasureAggregation | undefined;
  timeGrain?: TimeGrain | undefined;
  isGroupBy?: boolean | undefined;
};

export type ResolvedFilter = {
  fieldId: string;
  operator: ReportFilterOperator;
  values: Array<string | number | boolean | null>;
  entity: SemanticEntity;
  field: SemanticField;
  relationshipPath?: SemanticRelationshipPath | undefined;
};

export type ResolvedSort = {
  fieldId?: string | undefined;
  alias?: string | undefined;
  direction: "asc" | "desc";
  entity?: SemanticEntity | undefined;
  field?: SemanticField | undefined;
  relationshipPath?: SemanticRelationshipPath | undefined;
};

export type ResolvedGroupBy = {
  fieldId: string;
  entity: SemanticEntity;
  field: SemanticField;
  relationshipPath?: SemanticRelationshipPath | undefined;
  timeGrain?: TimeGrain | undefined;
};

export type ResolvedReport = {
  reportDefinition: ReportDefinition;
  rootEntity: SemanticEntity;
  selectedFields: ResolvedField[];
  filters: ResolvedFilter[];
  sorting: ResolvedSort[];
  groupBy?: ResolvedGroupBy[] | undefined;
  effectiveLimit: number;
  effectiveOffset: number;
};

export type ValidationResult =
  | { valid: true; resolved: ResolvedReport }
  | { valid: false; errors: ValidationError[] };

export class ReportValidator {
  static validate(definition: ReportDefinition, catalog: SemanticCatalog): ValidationResult {
    const errors: ValidationError[] = [];

    if (!definition || typeof definition !== "object") {
      return {
        valid: false,
        errors: [{ code: "INVALID_DEFINITION", message: "ReportDefinition must be an object." }],
      };
    }

    if (definition.version !== "1.0.0") {
      errors.push({
        code: "UNSUPPORTED_VERSION",
        message: `Report definition version '${definition.version}' is not supported. Must be '1.0.0'.`,
        field: "version",
      });
    }

    if (!definition.rootEntityId || typeof definition.rootEntityId !== "string") {
      errors.push({
        code: "MISSING_ROOT_ENTITY",
        message: "rootEntityId is required.",
        field: "rootEntityId",
      });
    }

    const entityMap = new Map<string, SemanticEntity>();
    for (const entity of catalog.entities) {
      entityMap.set(entity.id, entity);
    }

    const rootEntity = entityMap.get(definition.rootEntityId);
    if (!rootEntity) {
      errors.push({
        code: "UNKNOWN_ROOT_ENTITY",
        message: `Root entity '${definition.rootEntityId}' does not exist in the semantic catalog.`,
        field: "rootEntityId",
      });
      return { valid: false, errors };
    }
    const nonNullRootEntity: SemanticEntity = rootEntity;

    if (!Array.isArray(definition.selectedFields) || definition.selectedFields.length === 0) {
      errors.push({
        code: "EMPTY_SELECTED_FIELDS",
        message: "At least one field must be selected in selectedFields.",
        field: "selectedFields",
      });
    }

    // Helper: resolve a field and optional relationship
    function resolveFieldReference(
      fieldId: string,
      relationshipPathId?: string | undefined,
      contextField = "field",
      isAggregated = false,
    ): { entity: SemanticEntity; field: SemanticField; relationshipPath?: SemanticRelationshipPath } | null {
      if (!fieldId || typeof fieldId !== "string") {
        errors.push({
          code: "INVALID_FIELD_ID",
          message: "Field ID must be a non-empty string.",
          field: contextField,
        });
        return null;
      }

      // Check if root entity field without relationship path
      if (!relationshipPathId) {
        const rootField = nonNullRootEntity.fields.find((f) => f.id === fieldId || f.name === fieldId);
        if (rootField) {
          return { entity: nonNullRootEntity, field: rootField };
        }
      }

      // If relationship path is explicitly specified
      let relPath: SemanticRelationshipPath | undefined;
      if (relationshipPathId) {
        relPath = nonNullRootEntity.relationships.find((r) => r.id === relationshipPathId);
        if (!relPath) {
          relPath = resolveRelationshipPath(catalog, nonNullRootEntity.id, relationshipPathId);
        }
        if (!relPath) {
          errors.push({
            code: "UNKNOWN_RELATIONSHIP_PATH",
            message: `Relationship path '${relationshipPathId}' does not exist on entity '${nonNullRootEntity.id}'.`,
            field: contextField,
          });
          return null;
        }
      } else {
        // Infer relationship path by prefix in fieldId (e.g. "user.first_name" -> "user")
        const parts = fieldId.split(".");
        if (parts.length > 1 && parts[0] && parts[0] !== nonNullRootEntity.id) {
          const targetEntityId = parts[0];
          relPath = resolveRelationshipPath(catalog, nonNullRootEntity.id, targetEntityId);
          if (!relPath) {
            errors.push({
              code: "NO_RELATIONSHIP_PATH",
              message: `No relationship path exists from root entity '${nonNullRootEntity.id}' to '${targetEntityId}'.`,
              field: contextField,
            });
            return null;
          }
        }
      }

      if (!relPath) {
        errors.push({
          code: "UNKNOWN_FIELD",
          message: `Field '${fieldId}' was not found on root entity '${nonNullRootEntity.id}' and no relationship path was specified.`,
          field: contextField,
        });
        return null;
      }

      // ONE-TO-MANY SAFETY CHECK:
      // Reject one-to-many or many-to-many relationships in unaggregated table selections
      if (!isAggregated && (relPath.cardinality === "one-to-many" || relPath.cardinality === "many-to-many")) {
        errors.push({
          code: "ONE_TO_MANY_RELATIONSHIP",
          message: `Relationship '${relPath.id}' has cardinality '${relPath.cardinality}'. One-to-many relationships without aggregation are not permitted in Phase 1D.`,
          field: contextField,
        });
        return null;
      }

      const targetEntity = entityMap.get(relPath.toEntityId);
      if (!targetEntity) {
        errors.push({
          code: "UNKNOWN_TARGET_ENTITY",
          message: `Target entity '${relPath.toEntityId}' for relationship '${relPath.id}' was not found in catalog.`,
          field: contextField,
        });
        return null;
      }

      const targetField = targetEntity.fields.find(
        (f) => f.id === fieldId || f.name === fieldId || f.id === `${targetEntity.id}.${fieldId}`,
      );

      if (!targetField) {
        errors.push({
          code: "UNKNOWN_FIELD",
          message: `Field '${fieldId}' was not found on target entity '${targetEntity.id}'.`,
          field: contextField,
        });
        return null;
      }

      return { entity: targetEntity, field: targetField, relationshipPath: relPath };
    }

    // Resolve selectedFields
    const resolvedFields: ResolvedField[] = [];
    if (Array.isArray(definition.selectedFields)) {
      for (let i = 0; i < definition.selectedFields.length; i += 1) {
        const sel = definition.selectedFields[i];
        if (!sel || typeof sel !== "object") {
          errors.push({
            code: "INVALID_FIELD_OBJECT",
            message: `Selected field at index ${i} must be an object.`,
            field: `selectedFields[${i}]`,
          });
          continue;
        }

        const isAggregated = Boolean((sel as Record<string, unknown>).aggregation);
        const resolved = resolveFieldReference(
          sel.fieldId,
          sel.relationshipPathId,
          `selectedFields[${i}]`,
          isAggregated,
        );

        if (resolved) {
          resolvedFields.push({
            fieldId: sel.fieldId,
            alias: sel.alias,
            displayName: sel.alias ?? resolved.field.displayName,
            entity: resolved.entity,
            field: resolved.field,
            relationshipPath: resolved.relationshipPath,
          });
        }
      }
    }

    // Resolve filters
    const resolvedFilters: ResolvedFilter[] = [];
    if (Array.isArray(definition.filters)) {
      const validOps: ReportFilterOperator[] = [
        "equals",
        "not_equals",
        "greater_than",
        "greater_than_or_equal",
        "less_than",
        "less_than_or_equal",
        "between",
        "in",
        "not_in",
        "contains",
        "starts_with",
        "is_null",
        "is_not_null",
      ];

      for (let i = 0; i < definition.filters.length; i += 1) {
        const filter = definition.filters[i];
        if (!filter || typeof filter !== "object") {
          errors.push({
            code: "INVALID_FILTER_OBJECT",
            message: `Filter at index ${i} must be an object.`,
            field: `filters[${i}]`,
          });
          continue;
        }

        if (!validOps.includes(filter.operator)) {
          errors.push({
            code: "INVALID_FILTER_OPERATOR",
            message: `Invalid filter operator '${filter.operator}' at index ${i}.`,
            field: `filters[${i}].operator`,
          });
          continue;
        }

        const resolved = resolveFieldReference(
          filter.fieldId,
          filter.relationshipPathId,
          `filters[${i}]`,
        );

        if (!resolved) continue;

        // Operator value count validation
        if (filter.operator === "between") {
          if (!Array.isArray(filter.values) || filter.values.length !== 2) {
            errors.push({
              code: "INVALID_FILTER_VALUES",
              message: `Operator 'between' requires exactly two values at filter index ${i}.`,
              field: `filters[${i}].values`,
            });
            continue;
          }
        } else if (filter.operator === "in" || filter.operator === "not_in") {
          if (!Array.isArray(filter.values) || filter.values.length === 0) {
            errors.push({
              code: "INVALID_FILTER_VALUES",
              message: `Operator '${filter.operator}' requires a non-empty array of values at filter index ${i}.`,
              field: `filters[${i}].values`,
            });
            continue;
          }
        } else if (filter.operator !== "is_null" && filter.operator !== "is_not_null") {
          if (!Array.isArray(filter.values) || filter.values.length < 1) {
            errors.push({
              code: "INVALID_FILTER_VALUES",
              message: `Operator '${filter.operator}' requires at least one value at filter index ${i}.`,
              field: `filters[${i}].values`,
            });
            continue;
          }
        }

        resolvedFilters.push({
          fieldId: filter.fieldId,
          operator: filter.operator,
          values: filter.values ?? [],
          entity: resolved.entity,
          field: resolved.field,
          relationshipPath: resolved.relationshipPath,
        });
      }
    }

    // Resolve sorting
    const resolvedSorting: ResolvedSort[] = [];
    if (Array.isArray(definition.sorting)) {
      for (let i = 0; i < definition.sorting.length; i += 1) {
        const sort = definition.sorting[i];
        if (!sort || typeof sort !== "object") {
          errors.push({
            code: "INVALID_SORT_OBJECT",
            message: `Sort item at index ${i} must be an object.`,
            field: `sorting[${i}]`,
          });
          continue;
        }

        if (sort.direction !== "asc" && sort.direction !== "desc") {
          errors.push({
            code: "INVALID_SORT_DIRECTION",
            message: `Sort direction must be 'asc' or 'desc' at index ${i}.`,
            field: `sorting[${i}].direction`,
          });
          continue;
        }

        const resolved = resolveFieldReference(
          sort.fieldId,
          sort.relationshipPathId,
          `sorting[${i}]`,
        );

        if (resolved) {
          resolvedSorting.push({
            fieldId: sort.fieldId,
            direction: sort.direction,
            entity: resolved.entity,
            field: resolved.field,
            relationshipPath: resolved.relationshipPath,
          });
        }
      }
    }

    // Limit and Offset normalization
    let effectiveLimit = DEFAULT_LIMIT;
    if (definition.limit !== undefined) {
      if (!Number.isInteger(definition.limit) || definition.limit < 1) {
        errors.push({
          code: "INVALID_LIMIT",
          message: "limit must be a positive integer.",
          field: "limit",
        });
      } else {
        effectiveLimit = Math.min(definition.limit, MAX_LIMIT);
      }
    }

    let effectiveOffset = 0;
    if (definition.offset !== undefined) {
      if (!Number.isInteger(definition.offset) || definition.offset < 0) {
        errors.push({
          code: "INVALID_OFFSET",
          message: "offset must be a non-negative integer.",
          field: "offset",
        });
      } else {
        effectiveOffset = definition.offset;
      }
    }

    if (errors.length > 0) {
      return { valid: false, errors };
    }

    return {
      valid: true,
      resolved: {
        reportDefinition: definition,
        rootEntity,
        selectedFields: resolvedFields,
        filters: resolvedFilters,
        sorting: resolvedSorting,
        effectiveLimit,
        effectiveOffset,
      },
    };
  }
}
