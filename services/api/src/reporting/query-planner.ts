import type {
  QueryPlan,
  QueryPlanCondition,
  QueryPlanCte,
  QueryPlanGroupBy,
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

    // 1. Detect Multi-Fact Fan-Out:
    // If a report contains measures from 2 or more distinct one-to-many / many-to-many branches,
    // flat joining them produces an M x N Cartesian multiplication that inflates sums/counts.
    // In such cases, we generate CTE pre-aggregations grouped by the root join key.
    const oneToManyMeasureBranches = new Map<string, {
      relPath: SemanticRelationshipPath;
      measures: Array<{ index: number; field: typeof resolved.selectedFields[0] }>;
    }>();

    for (let i = 0; i < resolved.selectedFields.length; i += 1) {
      const sf = resolved.selectedFields[i];
      if (!sf || !sf.aggregation || !sf.relationshipPath) continue;

      const card = sf.relationshipPath.cardinality;
      if (card === "one-to-many" || card === "many-to-many") {
        const branchId = sf.relationshipPath.id;
        const entry = oneToManyMeasureBranches.get(branchId) || {
          relPath: sf.relationshipPath,
          measures: [],
        };
        entry.measures.push({ index: i, field: sf });
        oneToManyMeasureBranches.set(branchId, entry);
      }
    }

    const isMultiFactFanout = oneToManyMeasureBranches.size >= 2;
    const ctes: QueryPlanCte[] = [];
    const cteAliasByFieldId = new Map<string, { cteAlias: string; colAlias: string }>();

    if (isMultiFactFanout) {
      let cteIdx = 0;
      for (const [branchId, branchInfo] of oneToManyMeasureBranches.entries()) {
        const firstStep = branchInfo.relPath.steps[0];
        const lastStep = branchInfo.relPath.steps[branchInfo.relPath.steps.length - 1];
        if (!firstStep || !lastStep) continue;

        const cteAlias = `agg_${cteIdx}_${sanitizeIdentifier(branchInfo.relPath.toEntityId)}`;
        cteIdx += 1;

        const cteSelects = branchInfo.measures.map((m) => {
          const colAlias = `agg_val_${m.index}_${sanitizeIdentifier(m.field.field.name)}`;
          cteAliasByFieldId.set(`${m.field.fieldId}::${m.index}`, { cteAlias, colAlias });
          return {
            columnName: m.field.field.physicalSource.column,
            alias: colAlias,
            aggregation: m.field.aggregation,
          };
        });

        ctes.push({
          alias: cteAlias,
          sourceSchema: rootEntity.physicalSource.schema,
          sourceTable: lastStep.toTable,
          joinColumn: firstStep.toColumn,
          foreignJoinColumn: firstStep.fromColumn,
          selects: cteSelects,
        });
      }
    }

    // 2. Collect all relationship paths needed across selects, filters, sorting, and groupBy
    // (excluding paths handled entirely via CTEs)
    const relPathMap = new Map<string, SemanticRelationshipPath>();

    for (let i = 0; i < resolved.selectedFields.length; i += 1) {
      const f = resolved.selectedFields[i];
      if (!f || !f.relationshipPath) continue;
      if (isMultiFactFanout && cteAliasByFieldId.has(`${f.fieldId}::${i}`)) {
        continue;
      }
      relPathMap.set(f.relationshipPath.id, f.relationshipPath);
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
    if (resolved.groupBy) {
      for (const g of resolved.groupBy) {
        if (g.relationshipPath) {
          relPathMap.set(g.relationshipPath.id, g.relationshipPath);
        }
      }
    }

    // 3. Canonical Spanning Join Graph:
    // Builds a deduplicated join spanning tree so shared prefix relationships
    // (e.g. products -> deals_products -> deals, and products -> deals_products -> deals -> pipeline_stage)
    // are joined EXACTLY ONCE physically.
    const sortedRelPaths = Array.from(relPathMap.values()).sort((a, b) =>
      a.id.localeCompare(b.id),
    );

    const relPathFinalAliasMap = new Map<string, string>();
    const joins: QueryPlanJoin[] = [];
    const branchIndex = new Map<string, { alias: string }>();

    let tableJoinIndex = 1;
    let junctionJoinIndex = 0;

    for (const relPath of sortedRelPaths) {
      if (relPath.steps.length === 0) continue;

      let currentLeftAlias = rootAlias;

      for (let sIdx = 0; sIdx < relPath.steps.length; sIdx += 1) {
        const step = relPath.steps[sIdx];
        if (!step) continue;
        const isFinalStep = sIdx === relPath.steps.length - 1;

        const branchKey = `${currentLeftAlias}::${step.fromColumn}->${step.toTable}.${step.toColumn}`;
        const existingBranch = branchIndex.get(branchKey);

        if (existingBranch) {
          currentLeftAlias = existingBranch.alias;
          if (isFinalStep) {
            relPathFinalAliasMap.set(relPath.id, currentLeftAlias);
          }
        } else {
          let rightAlias: string;
          let entityId: string;

          if (isFinalStep) {
            rightAlias = `t${tableJoinIndex}_${sanitizeIdentifier(relPath.toEntityId)}`;
            tableJoinIndex += 1;
            entityId = relPath.toEntityId;
            relPathFinalAliasMap.set(relPath.id, rightAlias);
          } else {
            rightAlias = `j${junctionJoinIndex}_${sanitizeIdentifier(step.toTable)}`;
            junctionJoinIndex += 1;
            entityId = step.toTable;
          }

          joins.push({
            schema: rootEntity.physicalSource.schema,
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

          branchIndex.set(branchKey, { alias: rightAlias });
          currentLeftAlias = rightAlias;
        }
      }
    }

    // Helper to get table alias for a field
    function getTableAlias(relationshipPath?: SemanticRelationshipPath | undefined): string {
      if (!relationshipPath) return rootAlias;
      const alias = relPathFinalAliasMap.get(relationshipPath.id);
      if (!alias) return rootAlias;
      return alias;
    }

    // 4. Build SELECT expressions
    const selects: QueryPlanSelect[] = [];
    for (let i = 0; i < resolved.selectedFields.length; i += 1) {
      const sf = resolved.selectedFields[i];
      if (!sf) continue;

      const cteMapping = isMultiFactFanout ? cteAliasByFieldId.get(`${sf.fieldId}::${i}`) : undefined;
      const colAlias = sf.alias ?? `col_${i}_${sanitizeIdentifier(sf.field.name)}`;

      if (cteMapping) {
        selects.push({
          fieldId: sf.fieldId,
          displayName: sf.displayName,
          columnAlias: colAlias,
          tableAlias: cteMapping.cteAlias,
          columnName: cteMapping.colAlias,
          dataType: sf.field.dataType,
          semanticType: sf.field.semanticType,
          // Aggregation is already executed in the CTE
          aggregation: undefined,
        });
      } else {
        const tableAlias = getTableAlias(sf.relationshipPath);
        selects.push({
          fieldId: sf.fieldId,
          displayName: sf.displayName,
          columnAlias: colAlias,
          tableAlias,
          columnName: sf.field.physicalSource.column,
          dataType: sf.field.dataType,
          semanticType: sf.field.semanticType,
          ...(sf.aggregation ? { aggregation: sf.aggregation } : {}),
          ...(sf.timeGrain ? { timeGrain: sf.timeGrain } : {}),
        });
      }
    }

    // 5. Build WHERE conditions and parameters
    const parameters: unknown[] = [];
    const where: QueryPlanCondition[] = [];

    for (const filter of resolved.filters) {
      const tableAlias = getTableAlias(filter.relationshipPath);
      const paramIndexes: number[] = [];
      const filterValues = Array.isArray(filter.values) ? filter.values : [];

      if (filter.operator === "between") {
        parameters.push(filterValues[0] ?? "");
        paramIndexes.push(parameters.length);
        parameters.push(filterValues[1] ?? "");
        paramIndexes.push(parameters.length);
      } else if (filter.operator === "in" || filter.operator === "not_in") {
        for (const val of filterValues) {
          parameters.push(val);
          paramIndexes.push(parameters.length);
        }
      } else if (filter.operator !== "is_null" && filter.operator !== "is_not_null") {
        parameters.push(filterValues[0] ?? "");
        paramIndexes.push(parameters.length);
      }

      where.push({
        tableAlias,
        columnName: filter.field.physicalSource.column,
        operator: filter.operator,
        paramIndexes,
      });
    }

    // 6. Build GROUP BY expressions
    const groupBy: QueryPlanGroupBy[] = [];
    if (resolved.groupBy && resolved.groupBy.length > 0) {
      for (const gb of resolved.groupBy) {
        const tableAlias = getTableAlias(gb.relationshipPath);
        groupBy.push({
          tableAlias,
          columnName: gb.field.physicalSource.column,
          ...(gb.timeGrain ? { timeGrain: gb.timeGrain } : {}),
        });
      }
    } else if (selects.some((s) => s.aggregation || s.timeGrain)) {
      // If there are aggregated measures and unaggregated dimensions, group by dimensions
      for (const s of selects) {
        if (!s.aggregation && s.tableAlias !== "agg_") {
          groupBy.push({
            tableAlias: s.tableAlias,
            columnName: s.columnName,
            ...(s.timeGrain ? { timeGrain: s.timeGrain } : {}),
          });
        }
      }
    }

    // 7. Build ORDER BY expressions
    const orderBy: QueryPlanOrderBy[] = [];
    for (const sort of resolved.sorting) {
      const matchingSelect = selects.find((s) => {
        if (sort.alias && (s.columnAlias === sort.alias || s.displayName === sort.alias)) {
          return true;
        }
        if (sort.fieldId && s.fieldId === sort.fieldId) {
          const sortRelId = sort.relationshipPath?.id;
          const selectRelId = resolved.selectedFields.find(
            (sf) => (sf.alias === s.columnAlias || sf.displayName === s.displayName) && sf.fieldId === s.fieldId
          )?.relationshipPath?.id;
          return sortRelId === selectRelId;
        }
        return false;
      });

      if (
        matchingSelect &&
        (matchingSelect.aggregation ||
          matchingSelect.timeGrain ||
          (groupBy.length > 0) ||
          sort.alias)
      ) {
        orderBy.push({
          columnAlias: matchingSelect.columnAlias,
          direction: sort.direction.toUpperCase() as "ASC" | "DESC",
        });
      } else if (sort.field) {
        const tableAlias = getTableAlias(sort.relationshipPath);
        orderBy.push({
          tableAlias,
          columnName: sort.field.physicalSource.column,
          direction: sort.direction.toUpperCase() as "ASC" | "DESC",
        });
      } else if (sort.alias) {
        orderBy.push({
          columnAlias: sort.alias,
          direction: sort.direction.toUpperCase() as "ASC" | "DESC",
        });
      }
    }

    return {
      rootTable: {
        schema: rootEntity.physicalSource.schema,
        table: rootEntity.physicalSource.table,
        alias: rootAlias,
        entityId: rootEntity.id,
      },
      ...(ctes.length > 0 ? { ctes } : {}),
      joins,
      selects,
      where,
      ...(groupBy.length > 0 ? { groupBy } : {}),
      orderBy,
      limit: resolved.effectiveLimit,
      ...(resolved.effectiveOffset > 0 ? { offset: resolved.effectiveOffset } : {}),
      parameters,
    };
  }
}

