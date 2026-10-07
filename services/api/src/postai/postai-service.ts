import type { ConnectionMetadataStore } from "../connection-store.js";
import type { SecretStore } from "../secret-store.js";
import type { ReportStore } from "../reporting/report-store.js";
import { resolveStoredConnection } from "../connection-service.js";
import type {
  PostAIConversation,
  PostAIMessage,
  PostAIPlan,
  PostAIStep,
  PostAIArtifact,
  PostAIApproval,
} from "../../../../packages/shared/src/postai.js";
import type { PostAISessionStore, PostAIExecutionContext } from "./postai-types.js";
import { InMemoryPostAISessionStore } from "./postai-session.js";
import { PostAIToolRegistry } from "./postai-tools.js";
import { PostAIOrchestrator, type OrchestratorRunResult } from "./postai-orchestrator.js";
import { createPlan } from "./postai-plan.js";

/**
 * Top-level PostAI Service Facade
 */
export class PostAIService {
  private sessionStore: PostAISessionStore;
  private orchestrator: PostAIOrchestrator;
  private mStore: ConnectionMetadataStore;
  private sStore: SecretStore;
  private reportStore?: ReportStore | undefined;

  constructor(
    mStore: ConnectionMetadataStore,
    sStore: SecretStore,
    reportStore?: ReportStore | undefined,
    sessionStore: PostAISessionStore = new InMemoryPostAISessionStore(),
    toolRegistry = new PostAIToolRegistry(),
  ) {
    this.mStore = mStore;
    this.sStore = sStore;
    this.reportStore = reportStore;
    this.sessionStore = sessionStore;
    this.orchestrator = new PostAIOrchestrator(sessionStore, toolRegistry);
  }

  getSessionStore(): PostAISessionStore {
    return this.sessionStore;
  }

  getOrchestrator(): PostAIOrchestrator {
    return this.orchestrator;
  }

  /**
   * Creates a new isolated conversational analytics session.
   */
  async createConversation(
    ownerSubject: string,
    connectionId: string,
    title: string,
    metadata?: Record<string, unknown> | undefined,
  ): Promise<{ ok: true; conversation: PostAIConversation } | { ok: false; status: number; error: string; message: string }> {
    // 1. Verify connection ownership
    const connection = await resolveStoredConnection(connectionId, ownerSubject, this.mStore, this.sStore);
    if (!connection) {
      return {
        ok: false,
        status: 404,
        error: "CONNECTION_NOT_FOUND",
        message: "Connection was not found or access denied.",
      };
    }

    const conversation = await this.sessionStore.createConversation({
      ownerSubject,
      connectionId,
      title,
      metadata,
    });

    return {
      ok: true,
      conversation,
    };
  }

  /**
   * Retrieves conversation with ownerSubject isolation.
   */
  async getConversation(
    ownerSubject: string,
    conversationId: string,
  ): Promise<PostAIConversation | null> {
    return this.sessionStore.getConversation(conversationId, ownerSubject);
  }

  /**
   * Lists conversations belonging to the caller.
   */
  async listConversations(
    ownerSubject: string,
    connectionId?: string,
  ): Promise<PostAIConversation[]> {
    return this.sessionStore.listConversations(ownerSubject, connectionId);
  }

  /**
   * Appends a message to the conversation history.
   */
  async sendMessage(
    ownerSubject: string,
    conversationId: string,
    content: string,
    sender: "user" | "assistant" | "system" | "tool" = "user",
    metadata?: Record<string, unknown> | undefined,
  ): Promise<PostAIMessage> {
    return this.sessionStore.addMessage(conversationId, ownerSubject, {
      sender,
      content,
      metadata,
    });
  }

  /**
   * Creates and registers a new analytical execution plan.
   */
  async createPlan(
    ownerSubject: string,
    conversationId: string,
    title: string,
    goal: string,
    stepsInput: Array<Omit<PostAIStep, "id" | "state" | "result" | "error" | "startedAt" | "completedAt">>,
  ): Promise<{ ok: true; plan: PostAIPlan } | { ok: false; status: number; error: string; message: string }> {
    const conv = await this.sessionStore.getConversation(conversationId, ownerSubject);
    if (!conv) {
      return {
        ok: false,
        status: 404,
        error: "CONVERSATION_NOT_FOUND",
        message: "Conversation not found or access denied.",
      };
    }

    const plan = createPlan(conversationId, title, goal, stepsInput);
    await this.sessionStore.savePlan(plan, ownerSubject);
    await this.sessionStore.updateConversation(conversationId, ownerSubject, {
      state: "PLANNING",
      currentPlanId: plan.id,
    });

    return {
      ok: true,
      plan,
    };
  }

  /**
   * Approves a pending plan or step for human-in-the-loop governance.
   */
  async approvePlan(
    ownerSubject: string,
    planId: string,
    stepId?: string | undefined,
    reason?: string | undefined,
  ): Promise<{ ok: true; plan: PostAIPlan } | { ok: false; status: number; error: string; message: string }> {
    const plan = await this.sessionStore.getPlan(planId, ownerSubject);
    if (!plan) {
      return {
        ok: false,
        status: 404,
        error: "PLAN_NOT_FOUND",
        message: "Plan not found or access denied.",
      };
    }

    const approval: PostAIApproval = {
      id: `appr_${Date.now()}`,
      planId: plan.id,
      stepId,
      requestedAt: plan.updatedAt,
      status: "approved",
      approvedBy: ownerSubject,
      resolvedAt: new Date().toISOString(),
      reason: reason || "User approved execution step.",
    };

    const updatedPlan: PostAIPlan = {
      ...plan,
      state: "approved",
      approval,
      updatedAt: new Date().toISOString(),
    };

    await this.sessionStore.savePlan(updatedPlan, ownerSubject);

    return {
      ok: true,
      plan: updatedPlan,
    };
  }

  /**
   * Executes a plan using the PostAI Orchestrator.
   */
  async executePlan(
    ownerSubject: string,
    conversationId: string,
    planId: string,
    autoApprove = false,
  ): Promise<OrchestratorRunResult> {
    const conv = await this.sessionStore.getConversation(conversationId, ownerSubject);
    if (!conv) {
      throw new Error("Conversation not found or access denied.");
    }

    const plan = await this.sessionStore.getPlan(planId, ownerSubject);
    if (!plan) {
      throw new Error("Plan not found or access denied.");
    }

    const context: PostAIExecutionContext = {
      ownerSubject,
      connectionId: conv.connectionId,
      conversationId: conv.id,
      mStore: this.mStore,
      sStore: this.sStore,
      reportStore: this.reportStore,
    };

    return this.orchestrator.runPlan(plan, context, autoApprove);
  }

  /**
   * Retrieves an artifact.
   */
  async getArtifact(ownerSubject: string, artifactId: string): Promise<PostAIArtifact | null> {
    return this.sessionStore.getArtifact(artifactId, ownerSubject);
  }

  /**
   * Lists artifacts in a conversation.
   */
  async listArtifacts(ownerSubject: string, conversationId: string): Promise<PostAIArtifact[]> {
    return this.sessionStore.listArtifacts(conversationId, ownerSubject);
  }
}
