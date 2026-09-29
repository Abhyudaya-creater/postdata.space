import type { QueryPlan } from "../../../../packages/shared/src/reporting.js";
import { validateReadOnlySql } from "../../../../packages/sql-safety/src/policy.js";

export class SqlRenderer {
  static render(plan: QueryPlan, overFetchLimit = true): string {
    // 1. SELECT clause
    const selectCols = plan.selects.map((s) => {
      return `"${s.tableAlias}"."${s.columnName}" AS "${s.columnAlias}"`;
    });

    const selectClause = `SELECT\n  ${selectCols.join(",\n  ")}`;

    // 2. FROM clause
    const fromClause = `FROM "${plan.rootTable.schema}"."${plan.rootTable.table}" AS "${plan.rootTable.alias}"`;

    // 3. JOIN clauses
    const joinClauses: string[] = [];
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

    // 5. ORDER BY clause
    const orderClauses: string[] = [];
    for (const ord of plan.orderBy) {
      orderClauses.push(`"${ord.tableAlias}"."${ord.columnName}" ${ord.direction}`);
    }

    // 6. LIMIT & OFFSET
    // We over-fetch by 1 to detect if results are truncated
    const fetchLimit = overFetchLimit ? plan.limit + 1 : plan.limit;

    // Assemble SQL
    const parts = [selectClause, fromClause];
    if (joinClauses.length > 0) {
      parts.push(joinClauses.join("\n"));
    }
    if (whereClauses.length > 0) {
      parts.push(`WHERE ${whereClauses.join(" AND ")}`);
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
