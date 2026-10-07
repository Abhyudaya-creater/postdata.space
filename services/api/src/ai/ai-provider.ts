import type { ReportSpec, SemanticProfile } from "../../../../packages/shared/src/ai.js";
import type { PostAIToolDefinition } from "../../../../packages/shared/src/postai.js";

export type AiErrorCode =
  | "AI_PROVIDER_UNAVAILABLE"
  | "AI_INVALID_RESPONSE"
  | "AI_INVALID_REPORT_SPEC"
  | "AI_NO_VALID_RECOMMENDATIONS"
  | "AI_RATE_LIMIT_EXCEEDED"
  | "AI_REQUEST_TIMEOUT";

export class AiProviderError extends Error {
  readonly code: AiErrorCode;
  readonly details?: unknown;

  constructor(code: AiErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "AiProviderError";
    this.code = code;
    this.details = details;
  }
}

export type ToolCallRequest = {
  name: string;
  args: Record<string, unknown>;
};

export type AgentChatMessage = {
  role: "user" | "assistant" | "system" | "tool";
  content?: string | undefined;
  toolCalls?: ToolCallRequest[] | undefined;
  toolResult?: {
    name: string;
    result: unknown;
  } | undefined;
};

export type AgentChatResponse = {
  text?: string | undefined;
  toolCall?: ToolCallRequest | undefined;
};

export interface AiProvider {
  readonly providerName: string;
  readonly modelName: string;

  generateReportRecommendations(
    profile: SemanticProfile,
    maxRecommendations: number,
  ): Promise<ReportSpec[]>;

  generateReportSpecFromPrompt(
    profile: SemanticProfile,
    prompt: string,
  ): Promise<ReportSpec>;

  chatWithTools?(
    messages: AgentChatMessage[],
    tools: PostAIToolDefinition[],
    systemInstruction: string,
  ): Promise<AgentChatResponse>;
}
