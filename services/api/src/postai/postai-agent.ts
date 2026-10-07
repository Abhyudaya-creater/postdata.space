import { randomUUID } from "node:crypto";
import type { ConnectionMetadataStore } from "../connection-store.js";
import type { SecretStore } from "../secret-store.js";
import { resolveStoredConnection } from "../connection-service.js";
import type {
  PostAIArtifact,
  PostAIMessage,
  PostAIToolCall,
  PostAIToolDefinition,
} from "../../../../packages/shared/src/postai.js";
import type { PostAISessionStore, PostAIExecutionContext } from "./postai-types.js";
import { PostAIToolRegistry } from "./postai-tools.js";
import { POSTAI_SYSTEM_INSTRUCTION, buildPostAIContextPrompt } from "./postai-context.js";
import { getAiProvider } from "../ai/ai-service.js";
import type { AiProvider, AgentChatMessage } from "../ai/ai-provider.js";
import { discoverSemanticCatalog } from "../semantic/semantic-service.js";
import { buildSemanticProfile } from "../ai/semantic-profiler.js";

/**
 * Permitted tools in Phase P1A: Exploration & Discovery Core only.
 */
export const P1A_ALLOWED_TOOLS = new Set([
  "discover_schema",
  "get_semantic_catalog",
  "get_relationships",
]);

/**
 * Permitted tools in Phase P2A: Governed Conversational Analytics Core.
 */
export const P2A_ALLOWED_TOOLS = new Set([
  "discover_schema",
  "get_semantic_catalog",
  "get_relationships",
  "build_report_spec",
  "validate_report_spec",
  "preview_report",
]);

export const MAX_AGENT_ITERATIONS = 8;

export type PostAIAgentChatResult =
  | {
      ok: true;
      conversationId: string;
      message: string;
      toolCalls: PostAIToolCall[];
      artifacts: PostAIArtifact[];
    }
  | {
      ok: false;
      status: number;
      error: string;
      message: string;
      details?: unknown;
    };

/**
 * PostAI Autonomous Agent Loop (Phase P1A)
 */
export class PostAIAgent {
  private sessionStore: PostAISessionStore;
  private toolRegistry: PostAIToolRegistry;
  private mStore: ConnectionMetadataStore;
  private sStore: SecretStore;
  private aiProvider: AiProvider;

  constructor(
    mStore: ConnectionMetadataStore,
    sStore: SecretStore,
    sessionStore: PostAISessionStore,
    toolRegistry = new PostAIToolRegistry(),
    aiProvider: AiProvider = getAiProvider(),
  ) {
    this.mStore = mStore;
    this.sStore = sStore;
    this.sessionStore = sessionStore;
    this.toolRegistry = toolRegistry;
    this.aiProvider = aiProvider;
  }

  /**
   * Executes a conversational agent turn with autonomous tool-calling loop.
   */
  async chat(
    ownerSubject: string,
    conversationId: string,
    userPrompt: string,
  ): Promise<PostAIAgentChatResult> {
    const trimmedPrompt = String(userPrompt || "").trim();
    if (!trimmedPrompt) {
      return {
        ok: false,
        status: 400,
        error: "EMPTY_MESSAGE",
        message: "User message cannot be empty.",
      };
    }

    // 1. Verify conversation ownership
    const conversation = await this.sessionStore.getConversation(conversationId, ownerSubject);
    if (!conversation) {
      return {
        ok: false,
        status: 404,
        error: "CONVERSATION_NOT_FOUND",
        message: "Conversation was not found or access is denied.",
      };
    }

    // 2. Verify connection ownership
    const connection = await resolveStoredConnection(
      conversation.connectionId,
      ownerSubject,
      this.mStore,
      this.sStore,
    );
    if (!connection) {
      return {
        ok: false,
        status: 404,
        error: "CONNECTION_NOT_FOUND",
        message: "Database connection was not found or access is denied.",
      };
    }

    // 3. Record User Message
    await this.sessionStore.addMessage(conversationId, ownerSubject, {
      sender: "user",
      content: trimmedPrompt,
    });

    await this.sessionStore.updateConversation(conversationId, ownerSubject, {
      state: "UNDERSTANDING",
    });

    // 4. Build Sanitized Context (Grounding with SemanticProfile if available)
    let profile;
    try {
      const catResult = await discoverSemanticCatalog(
        conversation.connectionId,
        ownerSubject,
        this.mStore,
        this.sStore,
      );
      if (catResult.ok) {
        profile = buildSemanticProfile(catResult.catalog);
      }
    } catch {
      // Safe fallback if catalog discovery is deferred to tools
    }

    const storedMeta = await this.mStore.get(conversation.connectionId, ownerSubject);
    const connName = storedMeta?.name || connection.database;
    const recentArtifacts = await this.sessionStore.listArtifacts(conversationId, ownerSubject);
    const contextPrompt = buildPostAIContextPrompt(
      connName,
      connection.database,
      profile,
      recentArtifacts,
    );

    const systemInstructionWithContext = `${POSTAI_SYSTEM_INSTRUCTION}\n\n${contextPrompt}`;

    // 5. Expose ONLY P2A Allowed Tools
    const exposedTools: PostAIToolDefinition[] = this.toolRegistry
      .listTools()
      .filter((t) => P2A_ALLOWED_TOOLS.has(t.name));

    // 6. Build Message History for LLM
    const pastMessages = await this.sessionStore.listMessages(conversationId, ownerSubject);
    const chatMessages: AgentChatMessage[] = pastMessages.map((m) => {
      if (m.sender === "user") {
        return { role: "user", content: m.content };
      }
      if (m.sender === "assistant") {
        return {
          role: "assistant",
          content: m.content,
          toolCalls: m.toolCalls?.map((tc) => ({ name: tc.toolName, args: tc.input })),
        };
      }
      return { role: "user", content: m.content };
    });

    const executionContext: PostAIExecutionContext = {
      ownerSubject,
      connectionId: conversation.connectionId,
      conversationId,
      mStore: this.mStore,
      sStore: this.sStore,
    };

    const recordedToolCalls: PostAIToolCall[] = [];
    const generatedArtifacts: PostAIArtifact[] = [];
    let finalText = "";
    let iterations = 0;

    // 7. Autonomous Tool-Calling Loop
    if (typeof this.aiProvider.chatWithTools !== "function") {
      return {
        ok: false,
        status: 502,
        error: "AI_PROVIDER_UNSUPPORTED",
        message: "The configured AI provider does not support conversational tool calling.",
      };
    }

    while (iterations < MAX_AGENT_ITERATIONS) {
      iterations += 1;

      let modelResponse;
      try {
        modelResponse = await this.aiProvider.chatWithTools(
          chatMessages,
          exposedTools,
          systemInstructionWithContext,
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "AI model request failed.";
        await this.sessionStore.updateConversation(conversationId, ownerSubject, { state: "FAILED" });
        return {
          ok: false,
          status: 502,
          error: "AI_PROVIDER_FAILED",
          message,
        };
      }

      // If model returned a function/tool call
      if (modelResponse.toolCall) {
        const { name: toolName, args: toolArgs } = modelResponse.toolCall;
        const toolCallId = `tc_${randomUUID().slice(0, 8)}`;
        const startTime = Date.now();

        // Security check: strictly enforce P2A allowed tool whitelist
        if (!P2A_ALLOWED_TOOLS.has(toolName)) {
          const errMsg = `Tool '${toolName}' is not allowed or available in Phase P2A.`;
          const toolCallRecord: PostAIToolCall = {
            id: toolCallId,
            toolName,
            input: toolArgs || {},
            status: "error",
            error: errMsg,
            executionTimeMs: Date.now() - startTime,
          };
          recordedToolCalls.push(toolCallRecord);

          chatMessages.push({
            role: "assistant",
            toolCalls: [{ name: toolName, args: toolArgs || {} }],
          });
          chatMessages.push({
            role: "tool",
            toolResult: { name: toolName, result: { error: errMsg } },
          });
          continue;
        }

        // Validate arguments
        if (typeof toolArgs !== "object" || toolArgs === null) {
          const errMsg = "Invalid tool arguments: must be a JSON object.";
          const toolCallRecord: PostAIToolCall = {
            id: toolCallId,
            toolName,
            input: {},
            status: "error",
            error: errMsg,
            executionTimeMs: Date.now() - startTime,
          };
          recordedToolCalls.push(toolCallRecord);

          chatMessages.push({
            role: "assistant",
            toolCalls: [{ name: toolName, args: {} }],
          });
          chatMessages.push({
            role: "tool",
            toolResult: { name: toolName, result: { error: errMsg } },
          });
          continue;
        }

        // Execute Tool via PostAIToolRegistry
        const toolResult = await this.toolRegistry.executeTool(
          toolName,
          executionContext,
          toolArgs,
        );

        const executionTimeMs = Date.now() - startTime;
        const toolCallRecord: PostAIToolCall = {
          id: toolCallId,
          toolName,
          input: toolArgs,
          status: toolResult.ok ? "success" : "error",
          output: toolResult.data,
          error: toolResult.error,
          executionTimeMs,
        };
        recordedToolCalls.push(toolCallRecord);

        // Process artifacts
        if (toolResult.artifacts && toolResult.artifacts.length > 0) {
          for (const art of toolResult.artifacts) {
            await this.sessionStore.saveArtifact(art, ownerSubject);
            generatedArtifacts.push(art);
          }
        }

        // Append to chat context for next iteration
        chatMessages.push({
          role: "assistant",
          toolCalls: [{ name: toolName, args: toolArgs }],
        });
        chatMessages.push({
          role: "tool",
          toolResult: {
            name: toolName,
            result: toolResult.ok ? toolResult.data : { error: toolResult.error || toolResult.message },
          },
        });
      } else {
        // Model returned final text response
        finalText = modelResponse.text || "I have analyzed your database structure.";
        break;
      }
    }

    if (!finalText && iterations >= MAX_AGENT_ITERATIONS) {
      finalText = "Reached maximum tool exploration limit. Based on the discovered schema, here is the summary of your data.";
    }

    // 8. Record Assistant Message in Session Store
    await this.sessionStore.addMessage(conversationId, ownerSubject, {
      sender: "assistant",
      content: finalText,
      toolCalls: recordedToolCalls,
      artifacts: generatedArtifacts,
    });

    await this.sessionStore.updateConversation(conversationId, ownerSubject, {
      state: "IDLE",
    });

    return {
      ok: true,
      conversationId,
      message: finalText,
      toolCalls: recordedToolCalls,
      artifacts: generatedArtifacts,
    };
  }
}
