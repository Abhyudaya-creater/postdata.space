import type {
  QueryPlan,
  QueryPlanCondition,
  QueryPlanJoin,
  QueryPlanOrderBy,
  QueryPlanSelect,
} from "../../../../packages/shared/src/reporting.js";
import type { SemanticRelationshipPath } from "../../../../packages/shared/src/semantic.js";
import type { ResolvedReport } from "./report-validator.js";

function sanitizeIdentifier(name: string): string {
  return name.replace(/[^a-zA-Z0-9_]/g, "_").toLowerCase();
}

export class QueryPlanner {
  static plan(resolved: ResolvedReport): QueryPlan {
    const rootEntity = resolved.rootEntity;
    const rootAlias = `t0_${sanitizeIdentifier(rootEntity.id)}`;

    // Collect all relationship paths needed across selects, filters, sorting
    const relPathMap = new Map<string, SemanticRelationshipPath>();

    for (const f of resolved.selectedFields) {
      if (f.relationshipPath) {
        relPathMap.set(f.relationshipPath.id, f.relationshipPath);
      }
    }
    for (const f of resolved.filters) {
      if (f.relationshipPath) {
        relPathMap.set(f.relationshipPath.id, f.relationshipPath);
      }
    }
    for (const s of resolved.sorting) {
      if (s.relationshipPath) {
        relPathMap.set(s.relationshipPath.id, s.relationshipPath);
      }
    }

    // Deterministically sort relationship paths by ID
    const sortedRelPaths = Array.from(relPathMap.values()).sort((a, b) =>
      a.id.localeCompare(b.id),
    );

    // Map each relationship path ID to its final target table alias
    const relPathFinalAliasMap = new Map<string, string>();
    const joins: QueryPlanJoin[] = [];

    let joinIndex = 1;
    let junctionIndex = 0;

    for (const relPath of sortedRelPaths) {
      if (relPath.steps.length === 0) continue;

      let currentLeftAlias = rootAlias;

      for (let sIdx = 0; sIdx < relPath.steps.length; sIdx += 1) {
        const step = relPath.steps[sIdx];
        if (!step) continue;
        const isFinalStep = sIdx === relPath.steps.length - 1;

        let rightAlias: string;
        let entityId: string;

        if (isFinalStep) {
          rightAlias = `t${joinIndex}_${sanitizeIdentifier(relPath.toEntityId)}`;
          joinIndex += 1;
          entityId = relPath.toEntityId;
          relPathFinalAliasMap.set(relPath.id, rightAlias);
        } else {
          rightAlias = `j${junctionIndex}_${sanitizeIdentifier(step.toTable)}`;
          junctionIndex += 1;
          entityId = step.toTable;
        }

        joins.push({
          schema: rootEntity.physicalSource.schema, // standard schema (e.g. public)
          table: step.toTable,
          alias: rightAlias,
          joinType: "LEFT",
          entityId,
          relationshipPathId: relPath.id,
          on: [
            {
              leftTableAlias: currentLeftAlias,
              leftColumn: step.fromColumn,
              rightTableAlias: rightAlias,
              rightColumn: step.toColumn,
            },
          ],
        });

        currentLeftAlias = rightAlias;
      }
    }

    // Helper to get table alias for a field
    function getTableAlias(relationshipPath?: SemanticRelationshipPath | undefined): string {
      if (!relationshipPath) return rootAlias;
      const alias = relPathFinalAliasMap.get(relationshipPath.id);
      if (!alias) return rootAlias;
      return alias;
    }

    // Build SELECT expressions
    const selects: QueryPlanSelect[] = [];
    for (let i = 0; i < resolved.selectedFields.length; i += 1) {
      const sf = resolved.selectedFields[i];
      if (!sf) continue;
      const tableAlias = getTableAlias(sf.relationshipPath);
      const colAlias = `col_${i}_${sanitizeIdentifier(sf.field.name)}`;

      selects.push({
        fieldId: sf.fieldId,
        displayName: sf.displayName,
        columnAlias: colAlias,
        tableAlias,
        columnName: sf.field.physicalSource.column,
        dataType: sf.field.dataType,
        semanticType: sf.field.semanticType,
      });
    }

    // Build WHERE conditions and parameters
    const parameters: unknown[] = [];
    const where: QueryPlanCondition[] = [];

    for (const filter of resolved.filters) {
      const tableAlias = getTableAlias(filter.relationshipPath);
      const paramIndexes: number[] = [];

      if (filter.operator === "between") {
        parameters.push(filter.values[0]);
        paramIndexes.push(parameters.length); // 1-based parameter index
        parameters.push(filter.values[1]);
        paramIndexes.push(parameters.length);
      } else if (filter.operator === "in" || filter.operator === "not_in") {
        for (const val of filter.values) {
          parameters.push(val);
          paramIndexes.push(parameters.length);
        }
      } else if (filter.operator !== "is_null" && filter.operator !== "is_not_null") {
        parameters.push(filter.values[0]);
        paramIndexes.push(parameters.length);
      }

      where.push({
        tableAlias,
        columnName: filter.field.physicalSource.column,
        operator: filter.operator,
        paramIndexes,
      });
    }

    // Build ORDER BY expressions
    const orderBy: QueryPlanOrderBy[] = [];
    for (const sort of resolved.sorting) {
      const tableAlias = getTableAlias(sort.relationshipPath);
      orderBy.push({
        tableAlias,
        columnName: sort.field.physicalSource.column,
        direction: sort.direction.toUpperCase() as "ASC" | "DESC",
      });
    }

    return {
      rootTable: {
        schema: rootEntity.physicalSource.schema,
        table: rootEntity.physicalSource.table,
        alias: rootAlias,
        entityId: rootEntity.id,
      },
      joins,
      selects,
      where,
      orderBy,
      limit: resolved.effectiveLimit,
      ...(resolved.effectiveOffset > 0 ? { offset: resolved.effectiveOffset } : {}),
      parameters,
    };
  }
}
