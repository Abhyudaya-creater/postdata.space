import test, { describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { InMemoryConnectionMetadataStore } from "../services/api/src/connection-store.js";
import type { SecretStore } from "../services/api/src/secret-store.js";
import { InMemoryPostAISessionStore } from "../services/api/src/postai/postai-session.js";
import { PostAIToolRegistry } from "../services/api/src/postai/postai-tools.js";
import { PostAIAgent, P1A_ALLOWED_TOOLS, MAX_AGENT_ITERATIONS } from "../services/api/src/postai/postai-agent.js";
import type {
  AiProvider,
  AgentChatMessage,
  AgentChatResponse,
} from "../services/api/src/ai/ai-provider.js";
import type { PostAIToolDefinition } from "../packages/shared/src/postai.js";
import type { ReportSpec, SemanticProfile } from "../packages/shared/src/ai.js";
import { handlePostAiChat } from "../services/api/src/routes.js";
import type { AuthenticatedUser } from "../services/api/src/auth.js";
import { sampleSchemaCatalog } from "./fixtures/sample-schema.js";

class MockSecretStore implements SecretStore {
  private readonly secrets = new Map<string, string>();
  async put(ref: string, secret: string): Promise<void> {
    this.secrets.set(ref, secret);
  }
  async get(ref: string): Promise<string> {
    const val = this.secrets.get(ref);
    if (!val) throw new Error("Secret not found");
    return val;
  }
}

/**
 * Deterministic Mock AI Provider that simulates conversational tool calling.
 */
class ScriptableMockAiProvider implements AiProvider {
  readonly providerName = "mock-scriptable";
  readonly modelName = "mock-gemini-1.5";

  private responses: Array<AgentChatResponse | ((messages: AgentChatMessage[], tools: PostAIToolDefinition[]) => AgentChatResponse)> = [];
  public exposedToolsLog: PostAIToolDefinition[][] = [];
  public instructionsLog: string[] = [];
  public messagesLog: AgentChatMessage[][] = [];

  clear(): void {
    this.responses = [];
    this.exposedToolsLog = [];
    this.instructionsLog = [];
    this.messagesLog = [];
  }

  queueResponse(response: AgentChatResponse | ((messages: AgentChatMessage[], tools: PostAIToolDefinition[]) => AgentChatResponse)): void {
    this.responses.push(response);
  }

  async generateReportRecommendations(_profile: SemanticProfile, _max: number): Promise<ReportSpec[]> {
    return [];
  }

  async generateReportSpecFromPrompt(_profile: SemanticProfile, _prompt: string): Promise<ReportSpec> {
    throw new Error("Not used in agent test");
  }

  async chatWithTools(
    messages: AgentChatMessage[],
    tools: PostAIToolDefinition[],
    systemInstruction: string,
  ): Promise<AgentChatResponse> {
    this.exposedToolsLog.push([...tools]);
    this.instructionsLog.push(systemInstruction);
    this.messagesLog.push([...messages]);

    const next = this.responses.shift();
    if (!next) {
      return { text: "Default mock response" };
    }

    if (typeof next === "function") {
      return next(messages, tools);
    }

    return next;
  }
}

describe("PostAI Phase P1A: AI Tool-Calling Core", () => {
  const userA: AuthenticatedUser = {
    subject: "google-user-alice-111",
    email: "alice@example.com",
    emailVerified: true,
  };
  const userB: AuthenticatedUser = {
    subject: "google-user-bob-222",
    email: "bob@example.com",
    emailVerified: true,
  };
  const connectionIdA = "conn-alice-postgres";

  let mStore: InMemoryConnectionMetadataStore;
  let sStore: MockSecretStore;
  let sessionStore: InMemoryPostAISessionStore;
  let toolRegistry: PostAIToolRegistry;
  let mockAi: ScriptableMockAiProvider;
  let agent: PostAIAgent;

  test("setup test harness", async () => {
    mStore = new InMemoryConnectionMetadataStore();
    sStore = new MockSecretStore();
    sessionStore = new InMemoryPostAISessionStore();
    toolRegistry = new PostAIToolRegistry();
    mockAi = new ScriptableMockAiProvider();

    await sStore.put("secret-ref-alice", "mock-super-secret-password-12345");
    await mStore.create(
      {
        ownerSubject: userA.subject,
        name: "Production PostgreSQL",
        host: "localhost",
        port: 5432,
        database: "kylas_crm_prod",
        username: "postgres",
        ssl: false,
      },
      "secret-ref-alice",
      connectionIdA,
    );

    agent = new PostAIAgent(mStore, sStore, sessionStore, toolRegistry, mockAi);
  });

  beforeEach(() => {
    mockAi?.clear();
  });

  // 1. Tool exposure restriction (P2A allowed tools)
  test("1. Only P2A allowed tools (discover_schema, get_semantic_catalog, get_relationships, build_report_spec, validate_report_spec, preview_report) are exposed to the model", async () => {
    const conv = await sessionStore.createConversation({
      ownerSubject: userA.subject,
      connectionId: connectionIdA,
      title: "Tool Exposure Test",
    });

    mockAi.queueResponse({ text: "Here is what I found." });

    const result = await agent.chat(userA.subject, conv.id, "Hello data");
    assert.equal(result.ok, true);

    const exposed = mockAi.exposedToolsLog[0];
    assert.ok(exposed);
    assert.equal(exposed.length, 6);
    const names = exposed.map((t) => t.name);
    assert.ok(names.includes("discover_schema"));
    assert.ok(names.includes("get_semantic_catalog"));
    assert.ok(names.includes("get_relationships"));
    assert.ok(names.includes("build_report_spec"));
    assert.ok(names.includes("validate_report_spec"));
    assert.ok(names.includes("preview_report"));
    assert.ok(!names.includes("execute_report"), "execute_report must not be exposed in P2A");
    assert.ok(!names.includes("create_report_sheet"), "create_report_sheet must not be exposed in P2A");
  });

  // 2. Model calls discover_schema -> receives result -> final response
  test("2. Model can request discover_schema and process result into final response", async () => {
    const conv = await sessionStore.createConversation({
      ownerSubject: userA.subject,
      connectionId: connectionIdA,
      title: "Schema Discovery Chat",
    });

    // Step 1: Model requests discover_schema
    mockAi.queueResponse({
      toolCall: {
        name: "discover_schema",
        args: { forceRefresh: true },
      },
    });

    // Step 2: Model receives schema result and produces final answer
    mockAi.queueResponse((messages) => {
      const lastMsg = messages[messages.length - 1];
      assert.equal(lastMsg?.role, "tool");
      return { text: "Your database has several tables including leads, deals, and contacts." };
    });

    const result = await agent.chat(userA.subject, conv.id, "What tables exist in my database?");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.toolCalls.length, 1);
      assert.equal(result.toolCalls[0]?.toolName, "discover_schema");
      assert.equal(result.message, "Your database has several tables including leads, deals, and contacts.");
    }
  });

  // 3. Model calls get_semantic_catalog
  test("3. Model can request get_semantic_catalog", async () => {
    const conv = await sessionStore.createConversation({
      ownerSubject: userA.subject,
      connectionId: connectionIdA,
      title: "Semantic Discovery Chat",
    });

    mockAi.queueResponse({
      toolCall: {
        name: "get_semantic_catalog",
        args: {},
      },
    });

    mockAi.queueResponse({
      text: "I retrieved the semantic catalog with core CRM business entities.",
    });

    const result = await agent.chat(userA.subject, conv.id, "What business metrics do I have?");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.toolCalls.length, 1);
      assert.equal(result.toolCalls[0]?.toolName, "get_semantic_catalog");
    }
  });

  // 4. Model calls get_relationships
  test("4. Model can request get_relationships for entity connection analysis", async () => {
    const conv = await sessionStore.createConversation({
      ownerSubject: userA.subject,
      connectionId: connectionIdA,
      title: "Relationship Exploration Chat",
    });

    mockAi.queueResponse({
      toolCall: {
        name: "get_relationships",
        args: { entityId: "lead" },
      },
    });

    mockAi.queueResponse({
      text: "Leads connect to Users via owner and to Deals via conversion.",
    });

    const result = await agent.chat(userA.subject, conv.id, "How do leads connect to deals?");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.toolCalls.length, 1);
      assert.equal(result.toolCalls[0]?.toolName, "get_relationships");
      assert.equal(result.toolCalls[0]?.input.entityId, "lead");
    }
  });

  // 5. Unknown tools are rejected safely
  test("5. Unknown or unpermitted tools requested by model are rejected safely", async () => {
    const conv = await sessionStore.createConversation({
      ownerSubject: userA.subject,
      connectionId: connectionIdA,
      title: "Unknown Tool Test",
    });

    // Model attempts to call an unauthorized tool
    mockAi.queueResponse({
      toolCall: {
        name: "execute_arbitrary_sql",
        args: { sql: "DROP TABLE leads;" },
      },
    });

    // Model recovers after receiving rejection
    mockAi.queueResponse((messages) => {
      const last = messages[messages.length - 1];
      assert.equal(last?.role, "tool");
      assert.ok(JSON.stringify(last?.toolResult).includes("not allowed"));
      return { text: "I cannot execute arbitrary SQL queries." };
    });

    const result = await agent.chat(userA.subject, conv.id, "Run raw SQL");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.toolCalls.length, 1);
      assert.equal(result.toolCalls[0]?.status, "error");
      assert.ok(result.toolCalls[0]?.error?.includes("not allowed"));
      assert.equal(result.message, "I cannot execute arbitrary SQL queries.");
    }
  });

  // 6. Malformed tool arguments are rejected safely
  test("6. Malformed or invalid tool arguments are rejected without crashing", async () => {
    const conv = await sessionStore.createConversation({
      ownerSubject: userA.subject,
      connectionId: connectionIdA,
      title: "Malformed Args Test",
    });

    // Model sends null args
    mockAi.queueResponse({
      toolCall: {
        name: "get_relationships",
        args: null as unknown as Record<string, unknown>,
      },
    });

    mockAi.queueResponse({
      text: "Please specify an entity name.",
    });

    const result = await agent.chat(userA.subject, conv.id, "Show connections");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.toolCalls.length, 1);
      assert.equal(result.toolCalls[0]?.status, "error");
    }
  });

  // 7. Maximum iteration count is strictly enforced (No infinite loops)
  test("7. Maximum iteration count is strictly enforced to prevent infinite loops", async () => {
    const conv = await sessionStore.createConversation({
      ownerSubject: userA.subject,
      connectionId: connectionIdA,
      title: "Infinite Loop Defense Test",
    });

    // Queue 10 consecutive tool calls (exceeding MAX_AGENT_ITERATIONS of 5)
    for (let i = 0; i < 10; i++) {
      mockAi.queueResponse({
        toolCall: {
          name: "get_semantic_catalog",
          args: {},
        },
      });
    }

    const result = await agent.chat(userA.subject, conv.id, "Loop forever please");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.toolCalls.length, MAX_AGENT_ITERATIONS);
      assert.ok(result.message.length > 0);
    }
  });

  // 8. Tool failure is handled safely
  test("8. Tool execution failure returns structured error to model for recovery", async () => {
    const conv = await sessionStore.createConversation({
      ownerSubject: userA.subject,
      connectionId: connectionIdA,
      title: "Tool Failure Recovery Test",
    });

    // Model requests relationship for unknown entity
    mockAi.queueResponse({
      toolCall: {
        name: "get_relationships",
        args: { entityId: "ghost_table_xyz" },
      },
    });

    // Model gracefully explains that the entity does not exist
    mockAi.queueResponse({
      text: "The entity 'ghost_table_xyz' does not exist in your catalog.",
    });

    const result = await agent.chat(userA.subject, conv.id, "Check ghost table");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.toolCalls[0]?.status, "error");
      assert.equal(result.message, "The entity 'ghost_table_xyz' does not exist in your catalog.");
    }
  });

  // 9. Conversation context is preserved across turns
  test("9. Conversation history is preserved across multiple turns in session store", async () => {
    const conv = await sessionStore.createConversation({
      ownerSubject: userA.subject,
      connectionId: connectionIdA,
      title: "Multi-turn Chat Test",
    });

    // Turn 1
    mockAi.queueResponse({ text: "Hello! I am ready to explore your CRM database." });
    await agent.chat(userA.subject, conv.id, "Hi PostAI");

    // Turn 2
    mockAi.queueResponse({
      toolCall: { name: "get_semantic_catalog", args: {} },
    });
    mockAi.queueResponse({ text: "You have Lead, Deal, and Company entities." });
    await agent.chat(userA.subject, conv.id, "What entities exist?");

    const messages = await sessionStore.listMessages(conv.id, userA.subject);
    assert.equal(messages.length, 4); // User 1, Asst 1, User 2, Asst 2
    assert.equal(messages[0]?.sender, "user");
    assert.equal(messages[1]?.sender, "assistant");
    assert.equal(messages[2]?.sender, "user");
    assert.equal(messages[3]?.sender, "assistant");
  });

  // 10. Multi-tenant ownerSubject isolation
  test("10. User B cannot access User A's conversation or send messages", async () => {
    const convA = await sessionStore.createConversation({
      ownerSubject: userA.subject,
      connectionId: connectionIdA,
      title: "Alice Private Data",
    });

    const result = await agent.chat(userB.subject, convA.id, "Attempted intrusion");
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 404);
      assert.equal(result.error, "CONVERSATION_NOT_FOUND");
    }
  });

  // 11. Zero secrets in prompt context
  test("11. Database passwords and secret references never appear in model context or prompt", async () => {
    const conv = await sessionStore.createConversation({
      ownerSubject: userA.subject,
      connectionId: connectionIdA,
      title: "Zero Secret Invariant Test",
    });

    mockAi.queueResponse({ text: "Checking database." });
    await agent.chat(userA.subject, conv.id, "List my tables");

    const sentInstruction = mockAi.instructionsLog[0] || "";
    const sentMessages = JSON.stringify(mockAi.messagesLog[0] || []);

    assert.ok(!sentInstruction.includes("mock-super-secret-password-12345"), "Password must never appear in system instruction");
    assert.ok(!sentInstruction.includes("secret-ref-alice"), "Secret ref must not appear in system instruction");
    assert.ok(!sentMessages.includes("mock-super-secret-password-12345"), "Password must never appear in messages");
    assert.ok(!sentMessages.includes("secret-ref-alice"), "Secret ref must not appear in messages");
  });

  // 12. HTTP Route Handler handlePostAiChat
  test("12. handlePostAiChat HTTP route validates authentication, input, and returns structured response", async () => {
    const conv = await sessionStore.createConversation({
      ownerSubject: userA.subject,
      connectionId: connectionIdA,
      title: "API Chat Test",
    });

    mockAi.queueResponse({ text: "Response via HTTP API." });

    // Invalid body
    const resBad = await handlePostAiChat(null, userA, mStore, sStore, sessionStore, mockAi);
    assert.equal(resBad.status, 400);

    // Missing conversationId
    const resMissingConv = await handlePostAiChat({ message: "Hi" }, userA, mStore, sStore, sessionStore, mockAi);
    assert.equal(resMissingConv.status, 400);

    // Valid request
    const resValid = await handlePostAiChat(
      { conversationId: conv.id, message: "Hello via HTTP" },
      userA,
      mStore,
      sStore,
      sessionStore,
      mockAi,
    );
    assert.equal(resValid.status, 200);
    const body = resValid.body as { conversationId: string; message: string; toolCalls: unknown[] };
    assert.equal(body.conversationId, conv.id);
    assert.equal(body.message, "Response via HTTP API.");
  });
});
