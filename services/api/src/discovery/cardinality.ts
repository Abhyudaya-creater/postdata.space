import type { Cardinality } from "../../../../packages/shared/src/discovery.js";

/**
 * Checks if array a and array b contain the same elements (order-insensitive).
 */
export function areColumnSetsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((col, index) => col === sortedB[index]);
}

/**
 * Determines relationship cardinality based on foreign key source columns and
 * unique constraints / primary key on the source table.
 *
 * If the source foreign key column set is unique (matches PK or a unique constraint),
 * then at most one source row can exist per target row -> "one-to-one".
 * Otherwise, multiple source rows can reference the same target row -> "many-to-one".
 */
export function determineCardinality(
  sourceColumns: readonly string[],
  sourcePrimaryKey: readonly string[],
  sourceUniqueKeySets: ReadonlyArray<readonly string[]>,
): Cardinality {
  if (sourceColumns.length === 0) return "unknown";

  // Check if FK matches source primary key
  if (areColumnSetsEqual(sourceColumns, sourcePrimaryKey)) {
    return "one-to-one";
  }

  // Check if FK matches any unique constraint on the source table
  for (const uniqueCols of sourceUniqueKeySets) {
    if (areColumnSetsEqual(sourceColumns, uniqueCols)) {
      return "one-to-one";
    }
  }

  return "many-to-one";
}
