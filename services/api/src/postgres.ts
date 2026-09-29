import type { PostgresConnectionInput } from "./connection.js";

export type TestConnectionResult =
  | { ok: true; message: string }
  | { ok: false; code: "CONNECTION_FAILED"; message: string };

export async function testPostgresConnection(
  _input: PostgresConnectionInput,
): Promise<TestConnectionResult> {
  /*
   * Deliberately not connecting to a database yet.
   *
   * The next implementation step will add the PostgreSQL driver and a
   * bounded connection timeout. Keeping this seam explicit prevents the
   * HTTP layer from inventing a fake successful connection.
   */
  return {
    ok: false,
    code: "CONNECTION_FAILED",
    message: "PostgreSQL connector is not configured yet.",
  };
}
