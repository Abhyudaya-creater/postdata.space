export interface SecretStore {
  put(secretRef: string, secret: string): Promise<void>;
  get(secretRef: string): Promise<string>;
}

export class EnvironmentSecretStore implements SecretStore {
  async put(_secretRef: string, _secret: string): Promise<void> {
    throw new Error("EnvironmentSecretStore is read-only; use Google Cloud Secret Manager in production.");
  }

  async get(secretRef: string): Promise<string> {
    const value = process.env[secretRef];

    if (!value) {
      throw new Error("Requested database secret is not configured.");
    }

    return value;
  }
}

export function buildSecretReference(connectionId: string): string {
  return `POSTDATA_DB_PASSWORD_${connectionId}`;
}
