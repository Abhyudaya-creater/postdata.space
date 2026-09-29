const FORBIDDEN = /\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|VACUUM|CALL|DO)\b/i;

export type SqlValidation =
  | { allowed: true; normalizedSql: string }
  | { allowed: false; reason: string };

export function validateReadOnlySql(sql: string): SqlValidation {
  const normalizedSql = sql.trim();

  if (!normalizedSql) {
    return { allowed: false, reason: "SQL query is empty." };
  }

  if (normalizedSql.includes(";")) {
    return { allowed: false, reason: "Multiple SQL statements are not allowed." };
  }

  if (FORBIDDEN.test(normalizedSql)) {
    return { allowed: false, reason: "Only read-only SQL is allowed in Postdata v1." };
  }

  if (!/^(SELECT|WITH)\b/i.test(normalizedSql)) {
    return { allowed: false, reason: "Query must start with SELECT or WITH." };
  }

  return { allowed: true, normalizedSql };
}