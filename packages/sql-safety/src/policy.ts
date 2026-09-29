const FORBIDDEN_KEYWORDS = /\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|VACUUM|CALL|DO|COPY|SET|RESET|SHOW|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|PREPARE|EXECUTE|DEALLOCATE|LISTEN|NOTIFY|UNLISTEN|LOAD|LOCK)\b/i;

export type SqlValidation =
  | { allowed: true; normalizedSql: string }
  | { allowed: false; reason: string };

function stripSqlStringsAndQuotedIdentifiers(sql: string): string {
  let output = "";
  let state: "normal" | "single" | "double" = "normal";

  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];

    if (state === "normal") {
      if (char === "'") {
        state = "single";
        output += " ";
      } else if (char === '"') {
        state = "double";
        output += " ";
      } else {
        output += char;
      }
      continue;
    }

    if (state === "single") {
      if (char === "'") {
        if (sql[i + 1] === "'") {
          output += "  ";
          i += 1;
        } else {
          state = "normal";
          output += " ";
        }
      } else if (char === "\\") {
        output += " ";
        if (i + 1 < sql.length) {
          output += " ";
          i += 1;
        }
      } else {
        output += " ";
      }
      continue;
    }

    if (char === '"') {
      if (sql[i + 1] === '"') {
        output += "  ";
        i += 1;
      } else {
        state = "normal";
        output += " ";
      }
    } else {
      output += " ";
    }
  }

  return output;
}

function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\r\n]*/g, " ");
}

export function validateReadOnlySql(sql: string): SqlValidation {
  const normalizedSql = sql.trim();

  if (!normalizedSql) {
    return { allowed: false, reason: "SQL query is empty." };
  }

  if (normalizedSql.includes(";")) {
    return { allowed: false, reason: "Multiple SQL statements are not allowed." };
  }

  const lexicalSql = stripSqlStringsAndQuotedIdentifiers(stripSqlComments(normalizedSql));

  if (FORBIDDEN_KEYWORDS.test(lexicalSql)) {
    return { allowed: false, reason: "Only read-only SQL is allowed in Postdata v1." };
  }

  if (!/^(SELECT|WITH)\b/i.test(lexicalSql.trim())) {
    return { allowed: false, reason: "Query must start with SELECT or WITH." };
  }

  return { allowed: true, normalizedSql };
}
