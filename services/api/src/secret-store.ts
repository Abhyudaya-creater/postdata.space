export interface SecretStore {
  put(secretRef: string, secret: string): Promise<void>;
  get(secretRef: string): Promise<string>;
  delete?(secretRef: string): Promise<void>;
}

export class InMemorySecretStore implements SecretStore {
  private readonly secrets = new Map<string, string>();

  async put(secretRef: string, secret: string): Promise<void> {
    this.secrets.set(secretRef, secret);
  }

  async get(secretRef: string): Promise<string> {
    const value = this.secrets.get(secretRef);
    if (!value) {
      throw new Error("Requested database secret is not configured.");
    }
    return value;
  }

  async delete(secretRef: string): Promise<void> {
    this.secrets.delete(secretRef);
  }

  has(secretRef: string): boolean {
    return this.secrets.has(secretRef);
  }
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

  async delete(_secretRef: string): Promise<void> {
    // Environment variables cannot be deleted permanently at runtime
  }
}

export function buildSecretReference(connectionId: string): string {
  return `POSTDATA_DB_PASSWORD_${connectionId}`;
}

import { SecretManagerServiceClient } from "@google-cloud/secret-manager";

export class GoogleSecretManagerStore implements SecretStore {
  private readonly client = new SecretManagerServiceClient();
  private projectId: string;

  constructor(projectId = process.env.GOOGLE_CLOUD_PROJECT ?? process.env.GCLOUD_PROJECT ?? "") {
    this.projectId = projectId;
  }

  private async getProjectId(): Promise<string> {
    if (!this.projectId) {
      this.projectId = await this.client.getProjectId();
    }
    return this.projectId;
  }

  async put(secretRef: string, secret: string): Promise<void> {
    const projectId = await this.getProjectId();
    const parent = `projects/${projectId}`;
    const secretName = `${parent}/secrets/${secretRef}`;

    try {
      await this.client.getSecret({ name: secretName });
    } catch (error: unknown) {
      const code = (error as { code?: number }).code;
      if (code !== 5) throw error;

      await this.client.createSecret({
        parent,
        secretId: secretRef,
        secret: {
          replication: { automatic: {} },
          labels: { managed_by: "postdata" },
        },
      });
    }

    await this.client.addSecretVersion({
      parent: secretName,
      payload: { data: Buffer.from(secret, "utf8") },
    });
  }

  async get(secretRef: string): Promise<string> {
    const projectId = await this.getProjectId();
    const [version] = await this.client.accessSecretVersion({
      name: `projects/${projectId}/secrets/${secretRef}/versions/latest`,
    });

    const data = version.payload?.data;
    if (!data) throw new Error("Database secret is empty.");

    return Buffer.isBuffer(data) ? data.toString("utf8") : Buffer.from(data).toString("utf8");
  }

  async delete(secretRef: string): Promise<void> {
    const projectId = await this.getProjectId();
    const secretName = `projects/${projectId}/secrets/${secretRef}`;
    try {
      await this.client.deleteSecret({ name: secretName });
    } catch (error: unknown) {
      const code = (error as { code?: number }).code;
      if (code !== 5) {
        // Log safe diagnostic without credentials
        console.warn("Secret Manager deletion error for ref:", secretRef, error instanceof Error ? error.message : error);
      }
    }
  }
}
