import type { ReportSpec } from "../../../../packages/shared/src/ai.js";
import type { ConnectionMetadataStore } from "../connection-store.js";
import type { SecretStore } from "../secret-store.js";
import { resolveStoredConnection } from "../connection-service.js";
import { discoverSemanticCatalog } from "../semantic/semantic-service.js";
import { buildSemanticProfile } from "./semantic-profiler.js";
import { ReportSpecCompiler } from "./reportspec-compiler.js";
import type { AiProvider } from "./ai-provider.js";
import { VertexAiProvider } from "./vertex-ai-provider.js";

let defaultAiProvider: AiProvider | undefined;

export function getAiProvider(): AiProvider {
  if (!defaultAiProvider) {
    defaultAiProvider = new VertexAiProvider();
  }
  return defaultAiProvider;
}

export function setAiProvider(provider: AiProvider): void {
  defaultAiProvider = provider;
}

export type RecommendReportsResult =
  | {
      ok: true;
      recommendations: ReportSpec[];
      count: number;
    }
  | {
      ok: false;
      status: 400 | 404 | 502 | 503;
      error: string;
      message: string;
      details?: unknown;
    };

export type QueryReportSpecResult =
  | {
      ok: true;
      reportSpec: ReportSpec;
      explanation: string;
    }
  | {
      ok: false;
      status: 400 | 404 | 422 | 502 | 503;
      error: string;
      message: string;
      details?: unknown;
    };

export async function recommendReports(
  connectionId: string,
  userSubject: string,
  maxRecommendations: number,
  mStore: ConnectionMetadataStore,
  sStore: SecretStore,
  aiProvider: AiProvider = getAiProvider(),
  catalogResolver: (
    connId: string,
    subj: string,
    m: ConnectionMetadataStore,
    s: SecretStore,
  ) => Promise<any> = discoverSemanticCatalog,
): Promise<RecommendReportsResult> {
  const startTime = Date.now();

  // 1. Verify connection ownership
  const connection = await resolveStoredConnection(connectionId, userSubject, mStore, sStore);
  if (!connection) {
    return {
      ok: false,
      status: 404,
      error: "CONNECTION_NOT_FOUND",
      message: "Connection was not found.",
    };
  }

  // 2. Discover live SemanticCatalog
  const catalogResult = await catalogResolver(connectionId, userSubject, mStore, sStore);
  if (!catalogResult.ok) {
    return {
      ok: false,
      status: 503,
      error: catalogResult.error,
      message: catalogResult.message,
    };
  }
  const catalog = catalogResult.catalog;

  // 3. Build compact sanitized SemanticProfile
  const profile = buildSemanticProfile(catalog);

  // 4. Generate recommendations from AI Provider
  const boundedMax = Math.min(Math.max(1, maxRecommendations || 6), 10);
  let rawRecommendations: ReportSpec[];
  try {
    rawRecommendations = await aiProvider.generateReportRecommendations(profile, boundedMax);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "AI provider failed.";
    return {
      ok: false,
      status: 502,
      error: "AI_PROVIDER_UNAVAILABLE",
      message,
    };
  }

  // 5. Strictly validate EVERY recommendation using ReportSpecCompiler
  const validatedRecommendations: ReportSpec[] = [];
  let rejectedCount = 0;

  for (const rec of rawRecommendations) {
    const compilation = ReportSpecCompiler.compile(rec, catalog);
    if (compilation.valid) {
      validatedRecommendations.push(rec);
    } else {
      rejectedCount += 1;
    }
  }

  const latencyMs = Date.now() - startTime;

  // Observability logging (safe: no credentials or raw tokens)
  console.log(
    JSON.stringify({
      event: "ai_recommend_completed",
      connectionId,
      subject: userSubject,
      model: aiProvider.modelName,
      provider: aiProvider.providerName,
      latencyMs,
      generatedCount: rawRecommendations.length,
      acceptedCount: validatedRecommendations.length,
      rejectedCount,
    }),
  );

  return {
    ok: true,
    recommendations: validatedRecommendations,
    count: validatedRecommendations.length,
  };
}

export async function queryReportSpec(
  connectionId: string,
  userSubject: string,
  prompt: string,
  mStore: ConnectionMetadataStore,
  sStore: SecretStore,
  aiProvider: AiProvider = getAiProvider(),
  catalogResolver: (
    connId: string,
    subj: string,
    m: ConnectionMetadataStore,
    s: SecretStore,
  ) => Promise<any> = discoverSemanticCatalog,
): Promise<QueryReportSpecResult> {
  const startTime = Date.now();

  // 1. Verify connection ownership
  const connection = await resolveStoredConnection(connectionId, userSubject, mStore, sStore);
  if (!connection) {
    return {
      ok: false,
      status: 404,
      error: "CONNECTION_NOT_FOUND",
      message: "Connection was not found.",
    };
  }

  // 2. Discover live SemanticCatalog
  const catalogResult = await catalogResolver(connectionId, userSubject, mStore, sStore);
  if (!catalogResult.ok) {
    return {
      ok: false,
      status: 503,
      error: catalogResult.error,
      message: catalogResult.message,
    };
  }
  const catalog = catalogResult.catalog;

  // 3. Build compact sanitized SemanticProfile
  const profile = buildSemanticProfile(catalog);

  // 4. Generate ReportSpec from AI Provider
  let rawSpec: ReportSpec;
  try {
    rawSpec = await aiProvider.generateReportSpecFromPrompt(profile, prompt);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "AI provider failed.";
    return {
      ok: false,
      status: 502,
      error: "AI_PROVIDER_UNAVAILABLE",
      message,
    };
  }

  // 5. Strictly validate ReportSpec using ReportSpecCompiler
  const compilation = ReportSpecCompiler.compile(rawSpec, catalog);
  const latencyMs = Date.now() - startTime;

  if (!compilation.valid) {
    console.log(
      JSON.stringify({
        event: "ai_query_rejected",
        connectionId,
        subject: userSubject,
        model: aiProvider.modelName,
        latencyMs,
        errors: compilation.errors,
      }),
    );

    return {
      ok: false,
      status: 422,
      error: "AI_INVALID_REPORT_SPEC",
      message: "Generated report specification failed semantic catalog validation.",
      details: compilation.errors,
    };
  }

  // 6. Generate grounded explanation
  const spec = compilation.spec;
  const dimCount = spec.dimensions?.length ?? 0;
  const measureCount = spec.measures.length;
  const timeDesc = spec.timeDimension
    ? ` by ${spec.timeDimension.grain} using ${spec.timeDimension.fieldId}`
    : "";
  const explanation = `Configured '${spec.title}' targeting '${spec.primaryEntityId}' with ${measureCount} metric(s) and ${dimCount} grouping dimension(s)${timeDesc}.`;

  // Observability logging
  console.log(
    JSON.stringify({
      event: "ai_query_completed",
      connectionId,
      subject: userSubject,
      model: aiProvider.modelName,
      provider: aiProvider.providerName,
      latencyMs,
      reportSpecId: spec.id,
      chartType: spec.chartType,
    }),
  );

  return {
    ok: true,
    reportSpec: spec,
    explanation,
  };
}
