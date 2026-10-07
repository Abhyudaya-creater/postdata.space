import type { ConnectionMetadataStore } from "../connection-store.js";
import type { SecretStore } from "../secret-store.js";
import type { ReportStore } from "../reporting/report-store.js";
import type {
  PostAIConversation,
  PostAIMessage,
  PostAIPlan,
  PostAIArtifact,
  PostAIExecution,
  PostAIToolDefinition,
  PostAIToolResult,
  PostAIState,
} from "../../../../packages/shared/src/postai.js";

/**
 * Execution context injected into every PostAI tool invocation.
 * Enforces zero-secret exposure and owner isolation.
 */
export type PostAIExecutionContext = {
  ownerSubject: string;
  connectionId: string;
  conversationId: string;
  mStore: ConnectionMetadataStore;
  sStore: SecretStore;
  reportStore?: ReportStore | undefined;
  options?: {
    timeoutMs?: number | undefined;
    dryRun?: boolean | undefined;
  } | undefined;
};

/**
 * Interface that all PostAI tools must implement.
 */
export interface PostAITool {
  readonly definition: PostAIToolDefinition;
  execute(context: PostAIExecutionContext, input: Record<string, unknown>): Promise<PostAIToolResult>;
}

/**
 * Persistent or In-Memory storage contract for PostAI sessions and workspaces.
 */
export interface PostAISessionStore {
  createConversation(input: {
    ownerSubject: string;
    connectionId: string;
    title: string;
    metadata?: Record<string, unknown> | undefined;
  }): Promise<PostAIConversation>;

  getConversation(id: string, ownerSubject: string): Promise<PostAIConversation | null>;

  listConversations(ownerSubject: string, connectionId?: string): Promise<PostAIConversation[]>;

  updateConversation(
    id: string,
    ownerSubject: string,
    updates: {
      title?: string | undefined;
      state?: PostAIState | undefined;
      currentPlanId?: string | undefined;
      metadata?: Record<string, unknown> | undefined;
    },
  ): Promise<PostAIConversation | null>;

  deleteConversation(id: string, ownerSubject: string): Promise<boolean>;

  addMessage(
    conversationId: string,
    ownerSubject: string,
    message: Omit<PostAIMessage, "id" | "createdAt" | "conversationId">,
  ): Promise<PostAIMessage>;

  listMessages(conversationId: string, ownerSubject: string): Promise<PostAIMessage[]>;

  savePlan(plan: PostAIPlan, ownerSubject: string): Promise<PostAIPlan>;

  getPlan(planId: string, ownerSubject: string): Promise<PostAIPlan | null>;

  updatePlan(plan: PostAIPlan, ownerSubject: string): Promise<PostAIPlan>;

  saveArtifact(artifact: PostAIArtifact, ownerSubject: string): Promise<PostAIArtifact>;

  getArtifact(artifactId: string, ownerSubject: string): Promise<PostAIArtifact | null>;

  listArtifacts(conversationId: string, ownerSubject: string): Promise<PostAIArtifact[]>;

  saveExecution(execution: PostAIExecution, ownerSubject: string): Promise<PostAIExecution>;

  getExecution(executionId: string, ownerSubject: string): Promise<PostAIExecution | null>;

  updateExecution(execution: PostAIExecution, ownerSubject: string): Promise<PostAIExecution>;
}
