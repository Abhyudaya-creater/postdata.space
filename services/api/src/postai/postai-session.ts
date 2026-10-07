import { randomUUID } from "node:crypto";
import type {
  PostAIConversation,
  PostAIMessage,
  PostAIPlan,
  PostAIArtifact,
  PostAIExecution,
  PostAIState,
} from "../../../../packages/shared/src/postai.js";
import type { PostAISessionStore } from "./postai-types.js";

/**
 * In-memory implementation of PostAISessionStore with strict ownerSubject isolation.
 */
export class InMemoryPostAISessionStore implements PostAISessionStore {
  private conversations = new Map<string, PostAIConversation>();
  private messages = new Map<string, PostAIMessage[]>(); // conversationId -> messages
  private plans = new Map<string, PostAIPlan>(); // planId -> plan
  private artifacts = new Map<string, PostAIArtifact>(); // artifactId -> artifact
  private conversationArtifacts = new Map<string, string[]>(); // conversationId -> artifactIds
  private executions = new Map<string, PostAIExecution>(); // executionId -> execution

  async createConversation(input: {
    ownerSubject: string;
    connectionId: string;
    title: string;
    metadata?: Record<string, unknown> | undefined;
  }): Promise<PostAIConversation> {
    const id = `conv_${randomUUID().replace(/-/g, "")}`;
    const now = new Date().toISOString();

    const conversation: PostAIConversation = {
      id,
      ownerSubject: input.ownerSubject,
      connectionId: input.connectionId,
      title: input.title,
      createdAt: now,
      updatedAt: now,
      state: "IDLE",
    };

    if (input.metadata) {
      conversation.metadata = input.metadata;
    }

    this.conversations.set(id, conversation);
    this.messages.set(id, []);
    this.conversationArtifacts.set(id, []);

    return conversation;
  }

  async getConversation(id: string, ownerSubject: string): Promise<PostAIConversation | null> {
    const conv = this.conversations.get(id);
    if (!conv || conv.ownerSubject !== ownerSubject) {
      return null;
    }
    return conv;
  }

  async listConversations(ownerSubject: string, connectionId?: string): Promise<PostAIConversation[]> {
    const results: PostAIConversation[] = [];
    for (const conv of this.conversations.values()) {
      if (conv.ownerSubject === ownerSubject) {
        if (!connectionId || conv.connectionId === connectionId) {
          results.push(conv);
        }
      }
    }
    return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async updateConversation(
    id: string,
    ownerSubject: string,
    updates: {
      title?: string | undefined;
      state?: PostAIState | undefined;
      currentPlanId?: string | undefined;
      metadata?: Record<string, unknown> | undefined;
    },
  ): Promise<PostAIConversation | null> {
    const conv = await this.getConversation(id, ownerSubject);
    if (!conv) {
      return null;
    }

    const updated: PostAIConversation = {
      ...conv,
      title: updates.title ?? conv.title,
      state: updates.state ?? conv.state,
      updatedAt: new Date().toISOString(),
    };

    if (updates.currentPlanId !== undefined) {
      updated.currentPlanId = updates.currentPlanId;
    }
    if (updates.metadata !== undefined) {
      updated.metadata = updates.metadata;
    }

    this.conversations.set(id, updated);
    return updated;
  }

  async deleteConversation(id: string, ownerSubject: string): Promise<boolean> {
    const conv = await this.getConversation(id, ownerSubject);
    if (!conv) {
      return false;
    }

    this.conversations.delete(id);
    this.messages.delete(id);
    const artifactIds = this.conversationArtifacts.get(id) || [];
    for (const artId of artifactIds) {
      this.artifacts.delete(artId);
    }
    this.conversationArtifacts.delete(id);
    return true;
  }

  async addMessage(
    conversationId: string,
    ownerSubject: string,
    messageInput: Omit<PostAIMessage, "id" | "createdAt" | "conversationId">,
  ): Promise<PostAIMessage> {
    const conv = await this.getConversation(conversationId, ownerSubject);
    if (!conv) {
      throw new Error("Conversation not found or access denied.");
    }

    const id = `msg_${randomUUID().replace(/-/g, "")}`;
    const now = new Date().toISOString();

    const message: PostAIMessage = {
      id,
      conversationId,
      sender: messageInput.sender,
      content: messageInput.content,
      createdAt: now,
    };

    if (messageInput.toolCalls) {
      message.toolCalls = messageInput.toolCalls;
    }
    if (messageInput.artifacts) {
      message.artifacts = messageInput.artifacts;
    }
    if (messageInput.metadata) {
      message.metadata = messageInput.metadata;
    }

    const convMessages = this.messages.get(conversationId) || [];
    convMessages.push(message);
    this.messages.set(conversationId, convMessages);

    // Update conversation updatedAt timestamp
    conv.updatedAt = now;
    this.conversations.set(conversationId, conv);

    return message;
  }

  async listMessages(conversationId: string, ownerSubject: string): Promise<PostAIMessage[]> {
    const conv = await this.getConversation(conversationId, ownerSubject);
    if (!conv) {
      return [];
    }
    return [...(this.messages.get(conversationId) || [])];
  }

  async savePlan(plan: PostAIPlan, ownerSubject: string): Promise<PostAIPlan> {
    const conv = await this.getConversation(plan.conversationId, ownerSubject);
    if (!conv) {
      throw new Error("Cannot save plan: Conversation not found or access denied.");
    }
    this.plans.set(plan.id, plan);
    return plan;
  }

  async getPlan(planId: string, ownerSubject: string): Promise<PostAIPlan | null> {
    const plan = this.plans.get(planId);
    if (!plan) {
      return null;
    }
    const conv = await this.getConversation(plan.conversationId, ownerSubject);
    if (!conv) {
      return null;
    }
    return plan;
  }

  async updatePlan(plan: PostAIPlan, ownerSubject: string): Promise<PostAIPlan> {
    return this.savePlan(plan, ownerSubject);
  }

  async saveArtifact(artifact: PostAIArtifact, ownerSubject: string): Promise<PostAIArtifact> {
    const conv = await this.getConversation(artifact.conversationId, ownerSubject);
    if (!conv) {
      throw new Error("Cannot save artifact: Conversation not found or access denied.");
    }

    this.artifacts.set(artifact.id, artifact);
    const existing = this.conversationArtifacts.get(artifact.conversationId) || [];
    if (!existing.includes(artifact.id)) {
      existing.push(artifact.id);
      this.conversationArtifacts.set(artifact.conversationId, existing);
    }
    return artifact;
  }

  async getArtifact(artifactId: string, ownerSubject: string): Promise<PostAIArtifact | null> {
    const artifact = this.artifacts.get(artifactId);
    if (!artifact) {
      return null;
    }
    const conv = await this.getConversation(artifact.conversationId, ownerSubject);
    if (!conv) {
      return null;
    }
    return artifact;
  }

  async listArtifacts(conversationId: string, ownerSubject: string): Promise<PostAIArtifact[]> {
    const conv = await this.getConversation(conversationId, ownerSubject);
    if (!conv) {
      return [];
    }
    const artifactIds = this.conversationArtifacts.get(conversationId) || [];
    const results: PostAIArtifact[] = [];
    for (const artId of artifactIds) {
      const art = this.artifacts.get(artId);
      if (art) {
        results.push(art);
      }
    }
    return results;
  }

  async saveExecution(execution: PostAIExecution, ownerSubject: string): Promise<PostAIExecution> {
    const conv = await this.getConversation(execution.conversationId, ownerSubject);
    if (!conv) {
      throw new Error("Cannot save execution: Conversation not found or access denied.");
    }
    this.executions.set(execution.id, execution);
    return execution;
  }

  async getExecution(executionId: string, ownerSubject: string): Promise<PostAIExecution | null> {
    const execution = this.executions.get(executionId);
    if (!execution) {
      return null;
    }
    const conv = await this.getConversation(execution.conversationId, ownerSubject);
    if (!conv) {
      return null;
    }
    return execution;
  }

  async updateExecution(execution: PostAIExecution, ownerSubject: string): Promise<PostAIExecution> {
    return this.saveExecution(execution, ownerSubject);
  }
}
