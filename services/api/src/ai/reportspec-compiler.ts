import type {
  MeasureAggregation,
  ReportSpec,
  ReportSpecDimension,
  ReportSpecMeasure,
  ReportSpecTimeDimension,
  TimeGrain,
} from "../../../../packages/shared/src/ai.js";
import type { ReportDefinition, ReportFilter } from "../../../../packages/shared/src/reporting.js";
import type {
  SemanticCatalog,
  SemanticEntity,
  SemanticField,
  SemanticRelationshipPath,
} from "../../../../packages/shared/src/semantic.js";
import type {
  ResolvedField,
  ResolvedFilter,
  ResolvedGroupBy,
  ResolvedReport,
  ResolvedSort,
  ValidationError,
} from "../reporting/report-validator.js";

import { resolveRelationshipPath } from "../../../../packages/shared/src/report-builder.js";

const VALID_TIME_GRAINS: Set<TimeGrain> = new Set(["day", "week", "month", "quarter", "year"]);
const VALID_AGGREGATIONS: Set<MeasureAggregation> = new Set([
  "count",
  "count_distinct",
  "sum",
  "avg",
  "min",
  "max",
]);

export type ReportSpecCompilationResult =
  | { valid: true; resolved: ResolvedReport; spec: ReportSpec }
  | { valid: false; errors: ValidationError[] };

function findField(
  entity: SemanticEntity,
  fieldIdOrName: string,
): SemanticField | undefined {
  return entity.fields.find(
    (f) =>
      f.id === fieldIdOrName ||
      f.name === fieldIdOrName ||
      f.id === `${entity.id}.${fieldIdOrName}`,
  );
}

function resolveEntityAndField(
  catalog: SemanticCatalog,
  rootEntity: SemanticEntity,
  fieldId: string,
  relationshipPathId?: string,
): {
  entity?: SemanticEntity;
  field?: SemanticField;
  relationshipPath?: SemanticRelationshipPath;
  error?: ValidationError;
} {
  if (relationshipPathId) {
    let relPath = (rootEntity.relationships || []).find((r) => r.id === relationshipPathId);
    if (!relPath) {
      relPath = resolveRelationshipPath(catalog, rootEntity.id, relationshipPathId);
    }

    if (!relPath) {
      return {
        error: {
          code: "UNKNOWN_RELATIONSHIP",
          message: `Relationship path '${relationshipPathId}' was not found on primary entity '${rootEntity.id}'.`,
          field: relationshipPathId,
        },
      };
    }

    const targetEntity = catalog.entities.find((e) => e.id === relPath!.toEntityId);
    if (!targetEntity) {
      return {
        error: {
          code: "UNKNOWN_ENTITY",
          message: `Target entity '${relPath!.toEntityId}' for relationship '${relationshipPathId}' was not found.`,
          field: relationshipPathId,
        },
      };
    }

    const field = findField(targetEntity, fieldId);
    if (!field) {
      return {
        error: {
          code: "UNKNOWN_FIELD",
          message: `Field '${fieldId}' was not found on related entity '${targetEntity.id}'.`,
          field: fieldId,
        },
      };
    }

    return { entity: targetEntity, field, relationshipPath: relPath };
  }

  const rootField = findField(rootEntity, fieldId);
  if (rootField) {
    return { entity: rootEntity, field: rootField };
  }

  // Infer relationship path by prefix in fieldId (e.g. "deal.value" or "pipeline_stage.name")
  const parts = fieldId.split(".");
  if (parts.length > 1 && parts[0] && parts[0] !== rootEntity.id) {
    const targetEntityId = parts[0];
    const relPath = resolveRelationshipPath(catalog, rootEntity.id, targetEntityId);
    if (relPath) {
      const targetEntity = catalog.entities.find((e) => e.id === relPath.toEntityId);
      if (targetEntity) {
        const field = findField(targetEntity, fieldId) || findField(targetEntity, parts.slice(1).join("."));
        if (field) {
          return { entity: targetEntity, field, relationshipPath: relPath };
        }
      }
    }
  }

  return {
    error: {
      code: "UNKNOWN_FIELD",
      message: `Field '${fieldId}' was not found on primary entity '${rootEntity.id}'.`,
      field: fieldId,
    },
  };
}

function isNumericType(semanticType: string, dataType: string): boolean {
  if (semanticType === "number" || semanticType === "currency") return true;
  const lower = dataType.toLowerCase();
  return (
    lower.includes("int") ||
    lower.includes("numeric") ||
    lower.includes("decimal") ||
    lower.includes("float") ||
    lower.includes("double") ||
    lower.includes("real")
  );
}

function isDateTimeType(semanticType: string, dataType: string): boolean {
  if (semanticType === "datetime" || semanticType === "date") return true;
  const lower = dataType.toLowerCase();
  return lower.includes("time") || lower.includes("date");
}

export class ReportSpecCompiler {
  static compile(spec: ReportSpec, catalog: SemanticCatalog): ReportSpecCompilationResult {
    const errors: ValidationError[] = [];

    if (!spec || typeof spec !== "object") {
      return {
        valid: false,
        errors: [{ code: "INVALID_SPEC", message: "ReportSpec must be an object." }],
      };
    }

    // 1. Validate primaryEntityId
    const rootEntity = catalog.entities.find((e) => e.id === spec.primaryEntityId);
    if (!rootEntity) {
      return {
        valid: false,
        errors: [
          {
            code: "UNKNOWN_ENTITY",
            message: `Primary entity '${spec.primaryEntityId}' was not found in semantic catalog.`,
            field: "primaryEntityId",
          },
        ],
      };
    }

    const selectedFields: ResolvedField[] = [];
    const groupByList: ResolvedGroupBy[] = [];

    // 2. Validate Time Dimension (if present)
    if (spec.timeDimension) {
      const td = spec.timeDimension;
      if (!VALID_TIME_GRAINS.has(td.grain)) {
        errors.push({
          code: "INVALID_TIME_GRAIN",
          message: `Invalid time grain '${td.grain}'. Must be one of: day, week, month, quarter, year.`,
          field: "timeDimension.grain",
        });
      }

      const res = resolveEntityAndField(catalog, rootEntity, td.fieldId, td.relationshipPathId);
      if (res.error) {
        errors.push(res.error);
      } else if (res.entity && res.field) {
        if (!isDateTimeType(res.field.semanticType, res.field.dataType)) {
          errors.push({
            code: "INVALID_TIME_FIELD",
            message: `Field '${res.field.id}' has type '${res.field.semanticType}', which is not a date or datetime field.`,
            field: "timeDimension.fieldId",
          });
        } else {
          const alias = td.alias || td.fieldId;
          selectedFields.push({
            fieldId: res.field.id,
            alias,
            displayName: alias,
            entity: res.entity,
            field: res.field,
            relationshipPath: res.relationshipPath,
            timeGrain: td.grain,
            isGroupBy: true,
          });
          groupByList.push({
            fieldId: res.field.id,
            entity: res.entity,
            field: res.field,
            relationshipPath: res.relationshipPath,
            timeGrain: td.grain,
          });
        }
      }
    }

    // 3. Validate Dimensions (if present)
    if (spec.dimensions && spec.dimensions.length > 0) {
      for (let i = 0; i < spec.dimensions.length; i += 1) {
        const dim = spec.dimensions[i];
        if (!dim) continue;
        const res = resolveEntityAndField(catalog, rootEntity, dim.fieldId, dim.relationshipPathId);
        if (res.error) {
          errors.push(res.error);
        } else if (res.entity && res.field) {
          const alias = dim.alias || res.field.displayName;
          selectedFields.push({
            fieldId: res.field.id,
            alias,
            displayName: alias,
            entity: res.entity,
            field: res.field,
            relationshipPath: res.relationshipPath,
            isGroupBy: true,
          });
          groupByList.push({
            fieldId: res.field.id,
            entity: res.entity,
            field: res.field,
            relationshipPath: res.relationshipPath,
          });
        }
      }
    }

    // 4. Validate Measures
    if (!spec.measures || spec.measures.length === 0) {
      errors.push({
        code: "EMPTY_MEASURES",
        message: "ReportSpec must specify at least one measure.",
        field: "measures",
      });
    } else {
      for (let i = 0; i < spec.measures.length; i += 1) {
        const m = spec.measures[i];
        if (!m) continue;

        if (!VALID_AGGREGATIONS.has(m.aggregation)) {
          errors.push({
            code: "INVALID_AGGREGATION",
            message: `Invalid aggregation '${m.aggregation}'. Must be one of: count, count_distinct, sum, avg, min, max.`,
            field: `measures[${i}].aggregation`,
          });
          continue;
        }

        const res = resolveEntityAndField(catalog, rootEntity, m.fieldId, m.relationshipPathId);
        if (res.error) {
          errors.push(res.error);
        } else if (res.entity && res.field) {
          // Check aggregation type compatibility
          if (m.aggregation === "sum" || m.aggregation === "avg") {
            if (!isNumericType(res.field.semanticType, res.field.dataType)) {
              errors.push({
                code: "INCOMPATIBLE_AGGREGATION",
                message: `Aggregation '${m.aggregation}' cannot be applied to '${res.field.semanticType}' field '${res.field.id}'. Only numeric or currency fields support ${m.aggregation}.`,
                field: `measures[${i}]`,
              });
              continue;
            }
          } else if (m.aggregation === "min" || m.aggregation === "max") {
            if (
              !isNumericType(res.field.semanticType, res.field.dataType) &&
              !isDateTimeType(res.field.semanticType, res.field.dataType)
            ) {
              errors.push({
                code: "INCOMPATIBLE_AGGREGATION",
                message: `Aggregation '${m.aggregation}' cannot be applied to '${res.field.semanticType}' field '${res.field.id}'. Only numeric, currency, or date fields support ${m.aggregation}.`,
                field: `measures[${i}]`,
              });
              continue;
            }
          }

          const alias = m.alias || `${m.aggregation}_${res.field.name}`;
          selectedFields.push({
            fieldId: res.field.id,
            alias,
            displayName: alias,
            entity: res.entity,
            field: res.field,
            relationshipPath: res.relationshipPath,
            aggregation: m.aggregation,
          });
        }
      }
    }

    // 5. Validate Filters
    const resolvedFilters: ResolvedFilter[] = [];
    if (spec.filters && spec.filters.length > 0) {
      for (let i = 0; i < spec.filters.length; i += 1) {
        const f = spec.filters[i];
        if (!f) continue;
        const res = resolveEntityAndField(catalog, rootEntity, f.fieldId, f.relationshipPathId);
        if (res.error) {
          errors.push(res.error);
        } else if (res.entity && res.field) {
          let values: unknown[] = [];
          const rawF = f as unknown as Record<string, unknown>;
          if (Array.isArray(f.values)) {
            values = f.values;
          } else if (rawF.value !== undefined) {
            values = [rawF.value];
          } else if (rawF.val !== undefined) {
            values = [rawF.val];
          }

          resolvedFilters.push({
            fieldId: res.field.id,
            operator: f.operator || "equals",
            values: values as Array<string | number | boolean | null>,
            entity: res.entity,
            field: res.field,
            relationshipPath: res.relationshipPath,
          });
        }
      }
    }

    // 6. Validate Sorting
    const resolvedSorting: ResolvedSort[] = [];
    if (spec.sorting && spec.sorting.length > 0) {
      for (const s of spec.sorting) {
        if (!s) continue;
        if (s.fieldId) {
          const res = resolveEntityAndField(catalog, rootEntity, s.fieldId);
          resolvedSorting.push({
            fieldId: s.fieldId,
            alias: s.alias,
            direction: s.direction,
            entity: res.entity,
            field: res.field,
            relationshipPath: res.relationshipPath,
          });
        } else if (s.alias) {
          resolvedSorting.push({
            alias: s.alias,
            direction: s.direction,
          });
        }
      }
    }

    if (errors.length > 0) {
      return { valid: false, errors };
    }

    const effectiveLimit = Math.min(Math.max(1, spec.limit ?? 1_000), 10_000);

    const reportDefinition: ReportDefinition = {
      id: spec.id || `ai_report_${Date.now()}`,
      name: spec.title || "AI Report",
      version: "1.0.0",
      rootEntityId: rootEntity.id,
      selectedFields: selectedFields.map((sf) => ({
        fieldId: sf.fieldId,
        alias: sf.alias,
        relationshipPathId: sf.relationshipPath?.id,
      })),
      filters: spec.filters,
      limit: effectiveLimit,
    };

    const resolved: ResolvedReport = {
      reportDefinition,
      rootEntity,
      selectedFields,
      filters: resolvedFilters,
      sorting: resolvedSorting,
      ...(groupByList.length > 0 ? { groupBy: groupByList } : {}),
      effectiveLimit,
      effectiveOffset: 0,
    };

    return {
      valid: true,
      resolved,
      spec,
    };
  }
}
