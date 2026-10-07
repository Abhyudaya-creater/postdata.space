import type { QueryPlan } from "../../../../packages/shared/src/reporting.js";
import { validateReadOnlySql } from "../../../../packages/sql-safety/src/policy.js";

export class SqlRenderer {
  static render(plan: QueryPlan, overFetchLimit = true): string {
    // 0. CTE (Common Table Expressions) for Multi-Fact Pre-Aggregation
    const cteClauses: string[] = [];
    if (plan.ctes && plan.ctes.length > 0) {
      for (const cte of plan.ctes) {
        const cteSelects = cte.selects.map((s) => {
          let expr = `"${s.columnName}"`;
          if (s.aggregation) {
            switch (s.aggregation) {
              case "count":
                expr = `COUNT("${s.columnName}")`;
                break;
              case "count_distinct":
                expr = `COUNT(DISTINCT "${s.columnName}")`;
                break;
              case "sum":
                expr = `SUM("${s.columnName}")`;
                break;
              case "avg":
                expr = `AVG("${s.columnName}")`;
                break;
              case "min":
                expr = `MIN("${s.columnName}")`;
                break;
              case "max":
                expr = `MAX("${s.columnName}")`;
                break;
            }
          }
          return `${expr} AS "${s.alias}"`;
        });

        cteSelects.unshift(`"${cte.joinColumn}" AS "_join_key"`);

        cteClauses.push(
          `"${cte.alias}" AS (\n  SELECT\n    ${cteSelects.join(",\n    ")}\n  FROM "${cte.sourceSchema}"."${cte.sourceTable}"\n  GROUP BY "${cte.joinColumn}"\n)`
        );
      }
    }

    // 1. SELECT clause
    const selectCols = plan.selects.map((s) => {
      const isCteCol = s.tableAlias.startsWith("agg_");
      const colRef = `"${s.tableAlias}"."${s.columnName}"`;
      let expr = colRef;

      if (isCteCol) {
        expr = `COALESCE(${colRef}, 0)`;
      } else if (s.timeGrain) {
        expr = `DATE_TRUNC('${s.timeGrain}', ${colRef})`;
      } else if (s.aggregation) {
        switch (s.aggregation) {
          case "count":
            expr = `COUNT(${colRef})`;
            break;
          case "count_distinct":
            expr = `COUNT(DISTINCT ${colRef})`;
            break;
          case "sum":
            expr = `SUM(${colRef})`;
            break;
          case "avg":
            expr = `AVG(${colRef})`;
            break;
          case "min":
            expr = `MIN(${colRef})`;
            break;
          case "max":
            expr = `MAX(${colRef})`;
            break;
        }
      }
      return `${expr} AS "${s.columnAlias}"`;
    });

    const selectClause = `SELECT\n  ${selectCols.join(",\n  ")}`;

    // 2. FROM clause
    const fromClause = `FROM "${plan.rootTable.schema}"."${plan.rootTable.table}" AS "${plan.rootTable.alias}"`;

    // 3. JOIN clauses
    const joinClauses: string[] = [];

    // Add CTE joins if present
    if (plan.ctes && plan.ctes.length > 0) {
      for (const cte of plan.ctes) {
        joinClauses.push(
          `LEFT JOIN "${cte.alias}"\n  ON "${plan.rootTable.alias}"."${cte.foreignJoinColumn}" = "${cte.alias}"."_join_key"`
        );
      }
    }

    for (const join of plan.joins) {
      const onPredicates = join.on.map(
        (pred) =>
          `"${pred.leftTableAlias}"."${pred.leftColumn}" = "${pred.rightTableAlias}"."${pred.rightColumn}"`,
      );
      joinClauses.push(
        `${join.joinType} JOIN "${join.schema}"."${join.table}" AS "${join.alias}"\n  ON ${onPredicates.join(" AND ")}`,
      );
    }

    // 4. WHERE clause
    const whereClauses: string[] = [];
    for (const cond of plan.where) {
      const colRef = `"${cond.tableAlias}"."${cond.columnName}"`;
      switch (cond.operator) {
        case "equals":
          whereClauses.push(`${colRef} = $${cond.paramIndexes[0]}`);
          break;
        case "not_equals":
          whereClauses.push(`${colRef} != $${cond.paramIndexes[0]}`);
          break;
        case "greater_than":
          whereClauses.push(`${colRef} > $${cond.paramIndexes[0]}`);
          break;
        case "greater_than_or_equal":
          whereClauses.push(`${colRef} >= $${cond.paramIndexes[0]}`);
          break;
        case "less_than":
          whereClauses.push(`${colRef} < $${cond.paramIndexes[0]}`);
          break;
        case "less_than_or_equal":
          whereClauses.push(`${colRef} <= $${cond.paramIndexes[0]}`);
          break;
        case "between":
          whereClauses.push(`${colRef} BETWEEN $${cond.paramIndexes[0]} AND $${cond.paramIndexes[1]}`);
          break;
        case "in":
          whereClauses.push(`${colRef} IN (${cond.paramIndexes.map((i) => `$${i}`).join(", ")})`);
          break;
        case "not_in":
          whereClauses.push(`${colRef} NOT IN (${cond.paramIndexes.map((i) => `$${i}`).join(", ")})`);
          break;
        case "contains":
          whereClauses.push(`${colRef} ILIKE ('%' || $${cond.paramIndexes[0]} || '%')`);
          break;
        case "starts_with":
          whereClauses.push(`${colRef} ILIKE ($${cond.paramIndexes[0]} || '%')`);
          break;
        case "is_null":
          whereClauses.push(`${colRef} IS NULL`);
          break;
        case "is_not_null":
          whereClauses.push(`${colRef} IS NOT NULL`);
          break;
      }
    }

    // 5. GROUP BY clause
    const groupByClauses: string[] = [];
    if (plan.groupBy && plan.groupBy.length > 0) {
      for (const gb of plan.groupBy) {
        const colRef = `"${gb.tableAlias}"."${gb.columnName}"`;
        if (gb.timeGrain) {
          groupByClauses.push(`DATE_TRUNC('${gb.timeGrain}', ${colRef})`);
        } else {
          groupByClauses.push(colRef);
        }
      }
    }

    // 6. ORDER BY clause
    const orderClauses: string[] = [];
    for (const ord of plan.orderBy) {
      if (ord.columnAlias) {
        orderClauses.push(`"${ord.columnAlias}" ${ord.direction}`);
      } else if (ord.tableAlias && ord.columnName) {
        orderClauses.push(`"${ord.tableAlias}"."${ord.columnName}" ${ord.direction}`);
      }
    }

    // 7. LIMIT & OFFSET
    const fetchLimit = overFetchLimit ? plan.limit + 1 : plan.limit;

    // Assemble SQL
    const parts: string[] = [];
    if (cteClauses.length > 0) {
      parts.push(`WITH\n${cteClauses.join(",\n")}`);
    }
    parts.push(selectClause);
    parts.push(fromClause);
    if (joinClauses.length > 0) {
      parts.push(joinClauses.join("\n"));
    }
    if (whereClauses.length > 0) {
      parts.push(`WHERE ${whereClauses.join(" AND ")}`);
    }
    if (groupByClauses.length > 0) {
      parts.push(`GROUP BY ${groupByClauses.join(", ")}`);
    }
    if (orderClauses.length > 0) {
      parts.push(`ORDER BY ${orderClauses.join(", ")}`);
    }
    parts.push(`LIMIT ${fetchLimit}`);
    if (plan.offset && plan.offset > 0) {
      parts.push(`OFFSET ${plan.offset}`);
    }

    const renderedSql = parts.join("\n");

    // Pass through SQL safety validation
    const safety = validateReadOnlySql(renderedSql);
    if (!safety.allowed) {
      throw new Error(`Generated SQL failed safety check: ${safety.reason}`);
    }

    return renderedSql;
  }
}
