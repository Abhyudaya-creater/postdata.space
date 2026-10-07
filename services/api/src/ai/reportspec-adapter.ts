import type { ReportSpec } from "../../../../packages/shared/src/ai.js";
import type {
  ReportDefinition,
  ReportSelectedField,
  ReportSort,
} from "../../../../packages/shared/src/reporting.js";

/**
 * Backend adapter responsible for converting an analytical ReportSpec into
 * an executable ReportDefinition for the existing query engine.
 *
 * Strict invariants:
 * - Does NOT generate SQL
 * - Preserves primaryEntityId as rootEntityId
 * - Preserves time dimension, grain, and alias
 * - Preserves grouping dimensions, aliases, and relationship paths
 * - Preserves measures, aggregations, aliases, and relationship paths
 * - Preserves filters and sorting
 * - Preserves limit bounds
 */
export class ReportSpecAdapter {
  static toReportDefinition(spec: ReportSpec): ReportDefinition {
    if (!spec || typeof spec !== "object") {
      throw new Error("ReportSpec must be a non-null object.");
    }

    const selectedFields: ReportSelectedField[] = [];

    // 1. Time dimension
    if (spec.timeDimension) {
      selectedFields.push({
        fieldId: spec.timeDimension.fieldId,
        alias: spec.timeDimension.alias || spec.timeDimension.fieldId,
        relationshipPathId: spec.timeDimension.relationshipPathId,
        timeGrain: spec.timeDimension.grain,
      });
    }

    // 2. Dimensions
    if (Array.isArray(spec.dimensions)) {
      for (const dim of spec.dimensions) {
        if (!dim) continue;
        selectedFields.push({
          fieldId: dim.fieldId,
          alias: dim.alias || dim.fieldId,
          relationshipPathId: dim.relationshipPathId,
        });
      }
    }

    // 3. Measures
    if (Array.isArray(spec.measures)) {
      for (const m of spec.measures) {
        if (!m) continue;
        selectedFields.push({
          fieldId: m.fieldId,
          alias: m.alias || `${m.aggregation}_${m.fieldId}`,
          relationshipPathId: m.relationshipPathId,
          aggregation: m.aggregation,
        });
      }
    }

    // 4. Sorting
    const sorting: ReportSort[] = [];
    if (Array.isArray(spec.sorting)) {
      for (const s of spec.sorting) {
        if (!s) continue;
        sorting.push({
          fieldId: s.fieldId || s.alias || "",
          direction: s.direction || "asc",
        });
      }
    }

    const effectiveLimit = Math.min(Math.max(1, spec.limit ?? 1_000), 10_000);

    return {
      id: spec.id || `ai_report_${Date.now()}`,
      name: spec.title || "AI Report",
      version: "1.0.0",
      rootEntityId: spec.primaryEntityId,
      selectedFields,
      ...(spec.filters && spec.filters.length > 0 ? { filters: spec.filters } : {}),
      ...(sorting.length > 0 ? { sorting } : {}),
      limit: effectiveLimit,
    };
  }
}
