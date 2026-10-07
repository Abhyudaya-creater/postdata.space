import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

describe("Phase P1B: Sidebar PostAI Conversational UI Logic", () => {
  const sidebarPath = path.resolve(process.cwd(), "apps/sheets-addon/Sidebar.html");
  const sidebarHtml = fs.readFileSync(sidebarPath, "utf8");

  // Extract <script> content from Sidebar.html
  const scriptMatch = sidebarHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch && scriptMatch[1], "Sidebar.html must contain a <script> block");
  const scriptContent = scriptMatch[1];

  function createSidebarPostAiSandbox() {
    const elements: Record<string, any> = {};

    function getElement(id: string) {
      if (!elements[id]) {
        elements[id] = {
          id,
          value: "",
          textContent: "",
          innerHTML: "",
          style: { display: "none" },
          className: "",
          disabled: false,
          children: [] as any[],
          classList: {
            toggle: (cls: string, active: boolean) => {},
            add: (cls: string) => {},
            remove: (cls: string) => {},
          },
          appendChild: function (child: any) {
            this.children.push(child);
            if (typeof child.textContent === "string") {
              this.textContent += child.textContent;
            }
            if (typeof child.innerHTML === "string") {
              this.innerHTML += child.innerHTML;
            }
          },
          focus: () => {},
          scrollIntoView: () => {},
        };
      }
      return elements[id];
    }

    let lastCreatedConversationTitle = "";
    let lastChatCall: { conversationId: string; message: string } | null = null;
    let listConversationsCallsCount = 0;

    const sandbox: Record<string, any> = {
      console: console,
      window: {
        onload: null,
      },
      document: {
        getElementById: (id: string) => getElement(id),
        createElement: (tag: string) => ({
          tagName: tag.toUpperCase(),
          className: "",
          innerHTML: "",
          textContent: "",
          value: "",
          style: {},
          appendChild: function (child: any) {
            if (typeof child.textContent === "string") {
              this.textContent += child.textContent;
            }
          },
          setAttribute: (name: string, value: string) => {},
        }),
      },
      google: {
        script: {
          run: {
            _successHandler: null as any,
            _failureHandler: null as any,
            withSuccessHandler: function (cb: any) {
              this._successHandler = cb;
              return this;
            },
            withFailureHandler: function (cb: any) {
              this._failureHandler = cb;
              return this;
            },
            listPostAiConversationsFromSidebar: function (connId: string) {
              listConversationsCallsCount++;
              if (this._successHandler) {
                this._successHandler([
                  { id: "conv_test_001", title: "Existing Chat", createdAt: new Date().toISOString() },
                ]);
              }
            },
            createPostAiConversationFromSidebar: function (connId: string, title: string) {
              lastCreatedConversationTitle = title;
              if (this._successHandler) {
                this._successHandler({
                  id: "conv_new_999",
                  title: title || "Data Conversation",
                  connectionId: connId,
                });
              }
            },
            callPostAiChatFromSidebar: function (conversationId: string, message: string) {
              lastChatCall = { conversationId, message };
              if (this._successHandler) {
                this._successHandler({
                  conversationId,
                  message: "Analysis results for **leads** table:\n• 150 total leads\n• 45 active",
                  toolCalls: [
                    { name: "discover_schema", status: "success", executionTimeMs: 15 },
                    { name: "get_semantic_catalog", status: "success", executionTimeMs: 22 },
                  ],
                  artifacts: [
                    {
                      id: "art_s1",
                      type: "SCHEMA",
                      title: "Physical Schema",
                      summary: "46 tables • 545 columns",
                      data: { tableCount: 46, columnCount: 545, tables: [{ name: "lead", columnCount: 15 }] },
                    },
                  ],
                });
              }
            },
            listSavedReportsFromSidebar: () => {},
            saveReportFromSidebar: () => {},
            getSemanticCatalogFromSidebar: () => {},
            previewPostdataReportFromSidebar: () => {},
          },
        },
      },
      setTimeout: (fn: Function) => fn(),
      escapeHtml: (s: any) => String(s || ""),
    };

    const context = vm.createContext(sandbox);
    vm.runInContext(scriptContent + "\n; globalThis.state = state;", context);

    return {
      context,
      elements,
      getElement,
      getStats: () => ({
        lastCreatedConversationTitle,
        lastChatCall,
        listConversationsCallsCount,
      }),
    };
  }

  test("Sidebar.html script initializes PostAI state cleanly", () => {
    const { context } = createSidebarPostAiSandbox();
    assert.ok(context.state, "state object must be defined");
    assert.equal(context.state.activeNavTab, "postai");
    assert.equal(Array.isArray(context.state.postAiConversations), true);
    assert.equal(typeof context.initPostAi, "function");
    assert.equal(typeof context.submitPostAiMessage, "function");
    assert.equal(typeof context.startNewPostAiConversation, "function");
  });

  test("switchNavTab toggles PostAI workspace and hides Report Builder sticky bar", () => {
    const { context, getElement } = createSidebarPostAiSandbox();

    // Switch to postai
    context.switchNavTab("postai");
    assert.equal(context.state.activeNavTab, "postai");
    assert.equal(getElement("postAiSection").style.display, "block");
    assert.equal(getElement("reportsSection").style.display, "none");
    assert.equal(getElement("stickyActionBar").style.display, "none");

    // Switch to reports
    context.switchNavTab("reports");
    assert.equal(context.state.activeNavTab, "reports");
    assert.equal(getElement("postAiSection").style.display, "none");
    assert.equal(getElement("reportsSection").style.display, "block");
    assert.equal(getElement("stickyActionBar").style.display, "flex");
  });

  test("initPostAi populates conversations dropdown and selects first conversation", () => {
    const { context, getElement, getStats } = createSidebarPostAiSandbox();

    context.initPostAi("conn_pg_01");
    const stats = getStats();
    assert.equal(stats.listConversationsCallsCount, 1);
    assert.equal(context.state.postAiConversations.length, 1);
    assert.equal(context.state.postAiConversationId, "conv_test_001");
    const select = getElement("postAiConvSelect");
    assert.equal(select.children.length, 1);
    assert.ok(select.children[0].textContent.includes("Existing Chat"));
  });

  test("startNewPostAiConversation creates new conversation and resets messages container", () => {
    const { context, getElement, getStats } = createSidebarPostAiSandbox();
    context.state.connectionId = "conn_pg_01";

    context.startNewPostAiConversation();
    const stats = getStats();
    assert.ok(stats.lastCreatedConversationTitle.includes("Data Conversation"));
    assert.equal(context.state.postAiConversationId, "conv_new_999");
    assert.equal(getElement("postAiEmptyState").style.display, "block");
  });

  test("submitPostAiMessage sends user message, renders bubble, and executes chat call", () => {
    const { context, getElement, getStats } = createSidebarPostAiSandbox();
    context.state.connectionId = "conn_pg_01";
    context.state.postAiConversationId = "conv_test_001";

    getElement("postAiInput").value = "How are leads connected to deals?";
    context.submitPostAiMessage();

    const stats = getStats();
    assert.ok(stats.lastChatCall);
    assert.equal(stats.lastChatCall.conversationId, "conv_test_001");
    assert.equal(stats.lastChatCall.message, "How are leads connected to deals?");

    // Verify empty state is hidden and messages list contains elements
    assert.equal(getElement("postAiEmptyState").style.display, "none");
    assert.ok(getElement("postAiMessagesList").textContent.includes("How are leads connected to deals?"));
  });

  test("onPostAiSuccess renders assistant response, tool chips, formatted text, and artifact card", () => {
    const { context, getElement } = createSidebarPostAiSandbox();

    const mockResponse = {
      conversationId: "conv_test_001",
      message: "Here are your database entities:\n• **Leads**: 1,200 records\n• **Deals**: 450 records",
      toolCalls: [
        { name: "discover_schema", status: "success" },
        { name: "get_relationships", status: "success" },
      ],
      artifacts: [
        {
          id: "art_rel_01",
          type: "DATA_MODEL",
          title: "Verified Relationships",
          summary: "Verified 8 cross-entity paths",
          data: {
            relationships: [
              { fromEntityId: "lead", toEntityId: "deal", cardinality: "one_to_many" },
            ],
          },
        },
      ],
    };

    context.onPostAiSuccess(mockResponse);

    const listHtml = getElement("postAiMessagesList").innerHTML;
    assert.ok(listHtml.includes("Discovered Schema"), "Should render Discovered Schema tool chip");
    assert.ok(listHtml.includes("Relationships"), "Should render Relationships tool chip");
    assert.ok(listHtml.includes("<strong>Leads</strong>"), "Should render bold markdown");
    assert.ok(listHtml.includes("<li>"), "Should render bullet points");
    assert.ok(listHtml.includes("Verified Relationships"), "Should render artifact card title");
    assert.ok(listHtml.includes("View details"), "Should render View details button on artifact");
  });

  test("onPostAiFailure handles error safely and renders error notice", () => {
    const { context, getElement } = createSidebarPostAiSandbox();

    context.onPostAiFailure(new Error("Connection refused to postgres://secret_user:super_secret_pw@10.0.0.1:5432/db"));

    const listHtml = getElement("postAiMessagesList").innerHTML;
    assert.ok(listHtml.includes("PostAI Notice"), "Should render error notice header");
    // Verify password is NOT exposed in the rendered error
    assert.equal(listHtml.includes("super_secret_pw"), false, "Must sanitize password from error message");
  });

  test("sanitizeErrorMessage removes secrets, credentials, and handles limits cleanly", () => {
    const { context } = createSidebarPostAiSandbox();

    assert.equal(
      context.sanitizeErrorMessage("password='secretpassword123'"),
      "password=***"
    );
    assert.equal(
      context.sanitizeErrorMessage("postgres://user:mypassword@localhost:5432/crm"),
      "postgres://***@localhost:5432/crm"
    );
    assert.equal(
      context.sanitizeErrorMessage("Reached maximum tool exploration limit"),
      "PostAI reached its reasoning limit. Please try again."
    );
  });

  test("sendSuggestedPostAiPrompt populates input and triggers message submission", () => {
    const { context, getElement, getStats } = createSidebarPostAiSandbox();
    context.state.connectionId = "conn_pg_01";
    context.state.postAiConversationId = "conv_test_001";

    context.sendSuggestedPostAiPrompt("What data do I have?");
    const stats = getStats();
    assert.ok(stats.lastChatCall);
    assert.equal(stats.lastChatCall.message, "What data do I have?");
  });

  test("Phase P2A: renders REPORT artifact card with preview bars and Open in Builder button", () => {
    const { context, getElement } = createSidebarPostAiSandbox();

    const reportArtifact = {
      id: "art_rep_999",
      type: "REPORT",
      title: "Leads by Source",
      data: {
        reportSpec: {
          id: "spec_lead_src",
          title: "Leads by Source",
          primaryEntityId: "lead",
          chartType: "column",
          dimensions: [{ fieldId: "lead.source", alias: "Lead Source" }],
          measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
        },
        previewResult: {
          columns: [
            { name: "source", label: "Lead Source", semanticType: "picklist" },
            { name: "count", label: "Total Leads", semanticType: "number" },
          ],
          rows: [
            ["Website", 120],
            ["Referral", 85],
            ["Social", 45],
          ],
          totalRowsReturned: 3,
          executionTimeMs: 14,
        },
      },
    };

    context.onPostAiSuccess({
      conversationId: "conv_test_001",
      message: "Here is your requested lead breakdown.",
      artifacts: [reportArtifact],
    });

    const listHtml = getElement("postAiMessagesList").innerHTML;
    assert.ok(listHtml.includes("Leads by Source"), "Must render report title");
    assert.ok(listHtml.includes("Lead Source"), "Must render dimensions label");
    assert.ok(listHtml.includes("Total Leads"), "Must render measures label");
    assert.ok(listHtml.includes("COLUMN"), "Must render chart type");
    assert.ok(listHtml.includes("Website"), "Must render sample data labels");
    assert.ok(listHtml.includes("Open in Builder"), "Must render Open in Builder button");
  });

  test("Phase P2A: openPostAiSpecInBuilder loads canonical ReportSpec into Report Builder and switches tab", () => {
    const { context, getElement } = createSidebarPostAiSandbox();

    context.state.catalog = {
      entities: [
        {
          id: "lead",
          displayName: "Leads",
          fields: [
            { id: "lead.source", displayName: "Lead Source", dataType: "varchar", semanticType: "picklist" },
            { id: "lead.id", displayName: "Lead ID", dataType: "integer", semanticType: "number" },
          ],
          relationships: [],
        },
      ],
    };

    const targetSpec = {
      id: "spec_lead_src",
      title: "Leads by Source",
      primaryEntityId: "lead",
      chartType: "column",
      dimensions: [{ fieldId: "lead.source", alias: "Lead Source" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }],
    };

    context.state.postAiReportSpecs = {
      art_test_1: targetSpec,
    };

    context.openPostAiSpecInBuilder("art_test_1");

    // Verify state.builder is populated with canonical spec
    assert.equal(context.state.builder.title, "Leads by Source");
    assert.equal(context.state.builder.primaryEntityId, "lead");
    assert.equal(context.state.builder.chartType, "column");
    assert.equal(context.state.builder.dimensions.length, 1);
    assert.equal(context.state.builder.dimensions[0].fieldId, "lead.source");
    assert.equal(context.state.builder.measures.length, 1);
    assert.equal(context.state.builder.measures[0].fieldId, "lead.id");

    // Verify UI switched to Report Builder tab
    assert.equal(context.state.activeNavTab, "reports");
    assert.equal(getElement("reportsSection").style.display, "block");
    assert.equal(getElement("postAiSection").style.display, "none");
    assert.equal(getElement("stickyActionBar").style.display, "flex");
  });
});

