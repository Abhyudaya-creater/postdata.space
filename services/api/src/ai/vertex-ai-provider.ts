import { GoogleAuth } from "google-auth-library";
import type { ReportSpec, SemanticProfile } from "../../../../packages/shared/src/ai.js";
import type { PostAIToolDefinition } from "../../../../packages/shared/src/postai.js";
import {
  AiProviderError,
  type AiProvider,
  type AgentChatMessage,
  type AgentChatResponse,
} from "./ai-provider.js";
import {
  SYSTEM_INSTRUCTION,
  buildQueryPrompt,
  buildRecommendationsPrompt,
} from "./prompt-builder.js";

export type VertexAiConfig = {
  projectId?: string;
  location?: string;
  model?: string;
};

export const REPORT_SPEC_JSON_SCHEMA = {
  type: "OBJECT",
  properties: {
    id: { type: "STRING" },
    title: { type: "STRING" },
    description: { type: "STRING" },
    primaryEntityId: { type: "STRING" },
    dimensions: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          fieldId: { type: "STRING" },
          alias: { type: "STRING" },
          relationshipPathId: { type: "STRING" },
        },
        required: ["fieldId"],
      },
    },
    measures: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          fieldId: { type: "STRING" },
          aggregation: {
            type: "STRING",
            enum: ["count", "count_distinct", "sum", "avg", "min", "max"],
          },
          alias: { type: "STRING" },
          relationshipPathId: { type: "STRING" },
        },
        required: ["fieldId", "aggregation", "alias"],
      },
    },
    timeDimension: {
      type: "OBJECT",
      properties: {
        fieldId: { type: "STRING" },
        grain: {
          type: "STRING",
          enum: ["day", "week", "month", "quarter", "year"],
        },
        alias: { type: "STRING" },
        relationshipPathId: { type: "STRING" },
      },
      required: ["fieldId", "grain"],
    },
    chartType: {
      type: "STRING",
      enum: ["table", "bar", "column", "line", "pie", "donut"],
    },
    confidenceReason: { type: "STRING" },
  },
  required: ["id", "title", "description", "primaryEntityId", "measures", "chartType"],
};

export const REPORT_SPEC_LIST_JSON_SCHEMA = {
  type: "ARRAY",
  items: REPORT_SPEC_JSON_SCHEMA,
};

function stripCodeFences(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith("```json") && trimmed.endsWith("```")) {
    return trimmed.slice(7, -3).trim();
  }
  if (trimmed.startsWith("```") && trimmed.endsWith("```")) {
    return trimmed.slice(3, -3).trim();
  }
  return trimmed;
}

export class VertexAiProvider implements AiProvider {
  readonly providerName = "vertex";
  readonly modelName: string;
  private readonly projectId: string;
  private readonly location: string;
  private readonly auth: GoogleAuth;

  constructor(config?: VertexAiConfig) {
    this.projectId =
      config?.projectId ??
      process.env.POSTDATA_VERTEX_PROJECT_ID ??
      process.env.GOOGLE_CLOUD_PROJECT ??
      "postdata-510109";

    this.location =
      config?.location ??
      process.env.POSTDATA_VERTEX_LOCATION ??
      "us-central1";

    this.modelName =
      config?.model ??
      process.env.POSTDATA_VERTEX_MODEL ??
      "gemini-2.5-flash";

    this.auth = new GoogleAuth({
      scopes: ["https://www.googleapis.com/auth/cloud-platform"],
    });
  }

  private getEndpointUrl(): string {
    return `https://${this.location}-aiplatform.googleapis.com/v1/projects/${this.projectId}/locations/${this.location}/publishers/google/models/${this.modelName}:generateContent`;
  }

  private async callGemini(
    userPrompt: string,
    responseSchema: unknown,
  ): Promise<string> {
    const url = this.getEndpointUrl();
    const requestBody = {
      systemInstruction: {
        parts: [{ text: SYSTEM_INSTRUCTION }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: userPrompt }],
        },
      ],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: "application/json",
        responseSchema,
      },
    };

    try {
      const client = await this.auth.getClient();
      const response = await client.request<{
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
          finishReason?: string;
        }>;
      }>({
        url,
        method: "POST",
        data: requestBody,
        timeout: 30000,
      });

      const candidate = response.data?.candidates?.[0];
      const text = candidate?.content?.parts?.[0]?.text;

      if (!text || typeof text !== "string") {
        throw new AiProviderError(
          "AI_INVALID_RESPONSE",
          "Vertex AI returned an empty response.",
        );
      }

      return text;
    } catch (error: unknown) {
      if (error instanceof AiProviderError) throw error;
      const message = error instanceof Error ? error.message : "Unknown Vertex AI error";
      throw new AiProviderError(
        "AI_PROVIDER_UNAVAILABLE",
        `Vertex AI request failed: ${message}`,
      );
    }
  }

  async generateReportRecommendations(
    profile: SemanticProfile,
    maxRecommendations: number,
  ): Promise<ReportSpec[]> {
    const prompt = buildRecommendationsPrompt(profile, maxRecommendations);
    const rawJson = await this.callGemini(prompt, REPORT_SPEC_LIST_JSON_SCHEMA);

    try {
      const cleaned = stripCodeFences(rawJson);
      const parsed = JSON.parse(cleaned);

      if (!Array.isArray(parsed)) {
        throw new AiProviderError(
          "AI_INVALID_RESPONSE",
          "Vertex AI did not return a JSON array for recommendations.",
        );
      }

      return parsed as ReportSpec[];
    } catch (error: unknown) {
      if (error instanceof AiProviderError) throw error;
      throw new AiProviderError(
        "AI_INVALID_RESPONSE",
        `Failed to parse Vertex AI recommendation output: ${error instanceof Error ? error.message : "Invalid JSON"}`,
      );
    }
  }

  async generateReportSpecFromPrompt(
    profile: SemanticProfile,
    userPrompt: string,
  ): Promise<ReportSpec> {
    const prompt = buildQueryPrompt(profile, userPrompt);
    const rawJson = await this.callGemini(prompt, REPORT_SPEC_JSON_SCHEMA);

    try {
      const cleaned = stripCodeFences(rawJson);
      const parsed = JSON.parse(cleaned);

      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new AiProviderError(
          "AI_INVALID_RESPONSE",
          "Vertex AI did not return a valid ReportSpec object.",
        );
      }

      return parsed as ReportSpec;
    } catch (error: unknown) {
      if (error instanceof AiProviderError) throw error;
      throw new AiProviderError(
        "AI_INVALID_RESPONSE",
        `Failed to parse Vertex AI query output: ${error instanceof Error ? error.message : "Invalid JSON"}`,
      );
    }
  }

  async chatWithTools(
    messages: AgentChatMessage[],
    tools: PostAIToolDefinition[],
    systemInstruction: string,
  ): Promise<AgentChatResponse> {
    const url = this.getEndpointUrl();

    const functionDeclarations = tools.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));

    const contents = messages.map((m) => {
      if (m.role === "user") {
        return {
          role: "user",
          parts: [{ text: m.content || "" }],
        };
      }
      if (m.role === "assistant") {
        const parts: Array<Record<string, unknown>> = [];
        if (m.toolCalls && m.toolCalls.length > 0) {
          for (const tc of m.toolCalls) {
            parts.push({
              functionCall: {
                name: tc.name,
                args: tc.args,
              },
            });
          }
        }
        if (m.content) {
          parts.push({ text: m.content });
        }
        return {
          role: "model",
          parts: parts.length > 0 ? parts : [{ text: "" }],
        };
      }
      if (m.role === "tool" && m.toolResult) {
        return {
          role: "tool",
          parts: [
            {
              functionResponse: {
                name: m.toolResult.name,
                response: {
                  name: m.toolResult.name,
                  content: m.toolResult.result,
                },
              },
            },
          ],
        };
      }
      return {
        role: "user",
        parts: [{ text: m.content || "" }],
      };
    });

    const requestBody: Record<string, unknown> = {
      systemInstruction: {
        parts: [{ text: systemInstruction }],
      },
      contents,
      generationConfig: {
        temperature: 0.2,
      },
    };

    if (functionDeclarations.length > 0) {
      requestBody.tools = [{ functionDeclarations }];
    }

    try {
      const client = await this.auth.getClient();
      const response = await client.request<{
        candidates?: Array<{
          content?: {
            parts?: Array<{
              text?: string;
              functionCall?: {
                name?: string;
                args?: Record<string, unknown>;
              };
            }>;
          };
          finishReason?: string;
        }>;
      }>({
        url,
        method: "POST",
        data: requestBody,
        timeout: 30000,
      });

      const candidate = response.data?.candidates?.[0];
      const part = candidate?.content?.parts?.[0];

      if (part?.functionCall && part.functionCall.name) {
        return {
          toolCall: {
            name: part.functionCall.name,
            args: part.functionCall.args || {},
          },
        };
      }

      const text = part?.text ?? "";
      return { text };
    } catch (error: unknown) {
      if (error instanceof AiProviderError) throw error;
      const message = error instanceof Error ? error.message : "Unknown Vertex AI error";
      throw new AiProviderError(
        "AI_PROVIDER_UNAVAILABLE",
        `Vertex AI chat request failed: ${message}`,
      );
    }
  }
}
