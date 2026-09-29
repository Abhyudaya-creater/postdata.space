export type PostgresConnectionInput = {
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  ssl: boolean;
};

export type SanitizedConnection = Omit<PostgresConnectionInput, "password">;

export type ConnectionValidation =
  | { valid: true; value: PostgresConnectionInput }
  | { valid: false; errors: string[] };

export function validatePostgresConnection(input: unknown): ConnectionValidation {
  if (!input || typeof input !== "object") {
    return { valid: false, errors: ["Request body must be an object."] };
  }

  const value = input as Record<string, unknown>;
  const errors: string[] = [];

  if (typeof value.host !== "string" || !value.host.trim()) errors.push("host is required.");
  if (!Number.isInteger(value.port) || (value.port as number) < 1 || (value.port as number) > 65535) {
    errors.push("port must be an integer between 1 and 65535.");
  }
  if (typeof value.database !== "string" || !value.database.trim()) errors.push("database is required.");
  if (typeof value.username !== "string" || !value.username.trim()) errors.push("username is required.");
  if (typeof value.password !== "string" || !value.password) errors.push("password is required.");
  if (typeof value.ssl !== "boolean") errors.push("ssl must be a boolean.");

  if (errors.length) return { valid: false, errors };

  return {
    valid: true,
    value: {
      host: value.host as string,
      port: value.port as number,
      database: value.database as string,
      username: value.username as string,
      password: value.password as string,
      ssl: value.ssl as boolean,
    },
  };
}

export function sanitizeConnection(input: PostgresConnectionInput): SanitizedConnection {
  const { password: _password, ...safe } = input;
  return safe;
}
