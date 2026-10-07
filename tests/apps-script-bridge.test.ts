import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

interface MockHttpResponse {
  code: number;
  body: string;
}

interface MockFetchCall {
  url: string;
  options: {
    method?: string;
    muteHttpExceptions?: boolean;
    headers?: Record<string, string>;
    contentType?: string;
    payload?: string;
  };
}

interface MockSandboxOptions {
  mockResponses?: Map<string, MockHttpResponse> | ((url: string, method: string, payload?: string) => MockHttpResponse);
  scriptProperties?: Record<string, string | null>;
  identityToken?: string | null;
  onFetch?: (url: string, options: any) => MockHttpResponse | void;
}

function createAppsScriptSandbox(
  mockResponsesOrOptions: Map<string, MockHttpResponse> | ((url: string, method: string, payload?: string) => MockHttpResponse) | MockSandboxOptions = {}
) {
  const options: MockSandboxOptions = (
    mockResponsesOrOptions instanceof Map || typeof mockResponsesOrOptions === "function"
  ) ? { mockResponses: mockResponsesOrOptions } : mockResponsesOrOptions;

  const fetchCalls: MockFetchCall[] = [];
  const props: Record<string, string | null> = {
    POSTDATA_API_BASE_URL: "https://api.postdata.test",
    ...(options.scriptProperties || {})
  };

  const sandbox: Record<string, any> = {
    console: console,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (key: string) => (key in props ? props[key] : null)
      })
    },
    ScriptApp: {
      getIdentityToken: () => (options.identityToken !== undefined ? options.identityToken : "mock-google-id-token-xyz")
    },
    UrlFetchApp: {
      fetch: (url: string, fetchOptions: any) => {
        fetchCalls.push({ url, options: fetchOptions });
        if (options.onFetch) {
          const custom = options.onFetch(url, fetchOptions);
          if (custom) {
            return {
              getResponseCode: () => custom.code,
              getContentText: () => custom.body
            };
          }
        }
        let resp: MockHttpResponse;
        if (typeof options.mockResponses === "function") {
          resp = options.mockResponses(url, fetchOptions.method || "get", fetchOptions.payload);
        } else if (options.mockResponses instanceof Map) {
          resp = options.mockResponses.get(`${(fetchOptions.method || "get").toUpperCase()} ${url}`) || {
            code: 404,
            body: JSON.stringify({ error: "NOT_FOUND", message: "Not found" })
          };
        } else {
          resp = {
            code: 200,
            body: JSON.stringify({ ok: true })
          };
        }
        return {
          getResponseCode: () => resp.code,
          getContentText: () => resp.body
        };
      }
    },
    SpreadsheetApp: {
      ChartType: {
        COLUMN: "COLUMN",
        BAR: "BAR",
        LINE: "LINE",
        PIE: "PIE",
        AREA: "AREA",
        SCATTER: "SCATTER",
        TABLE: "TABLE",
      },
      getUi: () => ({
        alert: () => {},
        showSidebar: () => {},
        createAddonMenu: () => ({
          addItem: () => ({ addSeparator: () => ({ addItem: () => ({ addToUi: () => {} }) }) })
        })
      }),
      getActiveSpreadsheet: () => {
        if (!(sandbox as any)._sheetsMap) {
          (sandbox as any)._sheetsMap = new Map<string, any>();
        }
        const sheetsMap = (sandbox as any)._sheetsMap;
        return {
          getSheetByName: (name: string) => sheetsMap.get(name) || null,
          insertSheet: (name: string) => {
            const ranges: any[] = [];
            const charts: any[] = [];
            let frozenRows = 0;
            const sheet = {
              getName: () => name,
              clearContents: () => { ranges.length = 0; },
              getRange: (row: number, col: number, numRows: number, numCols: number) => {
                const rangeObj = {
                  row,
                  col,
                  numRows,
                  numCols,
                  getA1Notation: () => `A${row}:${String.fromCharCode(64 + col + numCols - 1)}${row + numRows - 1}`,
                  setValues: (vals: any[][]) => { rangeObj.values = vals; ranges.push(rangeObj); return rangeObj; },
                  setFontWeight: () => rangeObj,
                  setBackground: () => rangeObj,
                  values: undefined as any[][] | undefined,
                };
                return rangeObj;
              },
              setFrozenRows: (n: number) => { frozenRows = n; },
              getCharts: () => [...charts],
              removeChart: (c: any) => {
                const idx = charts.indexOf(c);
                if (idx >= 0) charts.splice(idx, 1);
              },
              newChart: () => {
                const chartConfig: any = { options: {} };
                const builder = {
                  setChartType: (type: any) => { chartConfig.chartType = type; return builder; },
                  addRange: (r: any) => { chartConfig.range = r; return builder; },
                  setNumHeaders: (n: number) => { chartConfig.numHeaders = n; return builder; },
                  setOption: (key: string, val: any) => { chartConfig.options[key] = val; return builder; },
                  setPosition: (row: number, col: number, ox: number, oy: number) => {
                    chartConfig.position = { row, col, ox, oy };
                    return builder;
                  },
                  build: () => ({ ...chartConfig }),
                };
                return builder;
              },
              insertChart: (c: any) => { charts.push(c); },
              _getRanges: () => ranges,
              _getCharts: () => charts,
              _getFrozenRows: () => frozenRows,
            };
            sheetsMap.set(name, sheet);
            return sheet;
          },
        };
      }
    },
    HtmlService: {
      createTemplateFromFile: () => ({
        evaluate: () => ({ setTitle: () => {} })
      })
    }
  };

  const context = vm.createContext(sandbox);
  const codeGsPath = path.resolve(process.cwd(), "apps/sheets-addon/Code.gs");
  const codeGs = fs.readFileSync(codeGsPath, "utf8");
  vm.runInContext(codeGs, context);

  return { context, fetchCalls };
}

describe("Phase D: Apps Script Saved Reports Bridge Functions", () => {
  const mockReportSpec = {
    title: "Leads by Source",
    primaryEntityId: "lead",
    chartType: "bar" as const,
    dimensions: [{ fieldId: "lead.source" }],
    measures: [{ fieldId: "lead.id", aggregation: "count" as const, label: "Total Leads" }],
    limit: 100
  };

  const sampleStoredReport = {
    id: "rep_sample_001",
    ownerSubject: "user_123",
    connectionId: "conn_pg_01",
    name: "Leads by Source",
    spec: mockReportSpec,
    createdAt: "2026-10-04T00:00:00.000Z",
    updatedAt: "2026-10-04T00:00:00.000Z"
  };

  test("listSavedReportsFromSidebar lists reports for connection and validates auth", () => {
    const { context, fetchCalls } = createAppsScriptSandbox(new Map([
      ["GET https://api.postdata.test/api/v1/reports?connectionId=conn_pg_01", {
        code: 200,
        body: JSON.stringify({ reports: [sampleStoredReport] })
      }]
    ]));

    const result = context.listSavedReportsFromSidebar("conn_pg_01");
    assert.equal(fetchCalls.length, 1);
    const call = fetchCalls[0];
    assert.ok(call);
    assert.equal(call.url, "https://api.postdata.test/api/v1/reports?connectionId=conn_pg_01");
    assert.equal(call.options.method, "get");
    assert.equal(call.options.headers?.Authorization, "Bearer mock-google-id-token-xyz");

    assert.equal(Array.isArray(result), true);
    assert.equal(result.length, 1);
    assert.equal(result[0].id, "rep_sample_001");
    assert.equal(result[0].name, "Leads by Source");
    assert.equal(result[0].connectionId, "conn_pg_01");
  });

  test("listSavedReportsFromSidebar without connectionId lists all user reports", () => {
    const { context, fetchCalls } = createAppsScriptSandbox(new Map([
      ["GET https://api.postdata.test/api/v1/reports", {
        code: 200,
        body: JSON.stringify({ reports: [sampleStoredReport] })
      }]
    ]));

    const result = context.listSavedReportsFromSidebar();
    assert.equal(fetchCalls.length, 1);
    const call = fetchCalls[0];
    assert.ok(call);
    assert.equal(call.url, "https://api.postdata.test/api/v1/reports");
    assert.equal(result.length, 1);
  });

  test("listSavedReportsFromSidebar throws descriptive error on API failure", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["GET https://api.postdata.test/api/v1/reports?connectionId=conn_invalid", {
        code: 404,
        body: JSON.stringify({ error: "CONNECTION_NOT_FOUND", message: "Connection does not exist." })
      }]
    ]));

    assert.throws(
      () => context.listSavedReportsFromSidebar("conn_invalid"),
      /Connection does not exist/
    );
  });

  test("saveReportFromSidebar validates inputs and saves report", () => {
    const { context, fetchCalls } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/reports", {
        code: 201,
        body: JSON.stringify({ report: sampleStoredReport })
      }]
    ]));

    // Validation checks
    assert.throws(() => context.saveReportFromSidebar("", "Report", mockReportSpec), /connectionId is required/);
    assert.throws(() => context.saveReportFromSidebar("conn_01", "", mockReportSpec), /Report name is required/);
    assert.throws(() => context.saveReportFromSidebar("conn_01", "Report", null), /Invalid report specification/);

    const saved = context.saveReportFromSidebar("conn_pg_01", "Leads by Source", mockReportSpec);
    assert.equal(fetchCalls.length, 1);
    const call = fetchCalls[0];
    assert.ok(call);
    assert.equal(call.url, "https://api.postdata.test/api/v1/reports");
    assert.equal(call.options.method, "post");
    assert.equal(call.options.headers?.Authorization, "Bearer mock-google-id-token-xyz");

    const sentPayload = JSON.parse(call.options.payload!);
    assert.equal(sentPayload.connectionId, "conn_pg_01");
    assert.equal(sentPayload.name, "Leads by Source");
    assert.deepEqual(sentPayload.spec, mockReportSpec);

    assert.equal(saved.id, "rep_sample_001");
    assert.equal(saved.name, "Leads by Source");
  });

  test("saveReportFromSidebar formats validation error details on failure", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/reports", {
        code: 400,
        body: JSON.stringify({
          error: "VALIDATION_ERROR",
          message: "Report validation failed",
          details: [{ field: "spec.dimensions", message: "At least one dimension required" }]
        })
      }]
    ]));

    assert.throws(
      () => context.saveReportFromSidebar("conn_01", "Invalid Report", mockReportSpec),
      /Report validation failed \(At least one dimension required\)/
    );
  });

  test("getSavedReportFromSidebar retrieves report by ID", () => {
    const { context, fetchCalls } = createAppsScriptSandbox(new Map([
      ["GET https://api.postdata.test/api/v1/reports/rep_sample_001", {
        code: 200,
        body: JSON.stringify({ report: sampleStoredReport })
      }]
    ]));

    assert.throws(() => context.getSavedReportFromSidebar(""), /reportId is required/);

    const report = context.getSavedReportFromSidebar("rep_sample_001");
    assert.equal(fetchCalls.length, 1);
    const call = fetchCalls[0];
    assert.ok(call);
    assert.equal(call.url, "https://api.postdata.test/api/v1/reports/rep_sample_001");
    assert.equal(report.id, "rep_sample_001");
    assert.equal(report.name, "Leads by Source");
  });

  test("getSavedReportFromSidebar throws when report not found or unauthorized", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["GET https://api.postdata.test/api/v1/reports/rep_unknown", {
        code: 404,
        body: JSON.stringify({ error: "REPORT_NOT_FOUND", message: "Report not found." })
      }]
    ]));

    assert.throws(
      () => context.getSavedReportFromSidebar("rep_unknown"),
      /Report not found/
    );
  });

  test("updateSavedReportFromSidebar updates report and validates payload", () => {
    const updatedReport = {
      ...sampleStoredReport,
      name: "Updated Leads Title",
      updatedAt: "2026-10-04T01:00:00.000Z"
    };

    const { context, fetchCalls } = createAppsScriptSandbox(new Map([
      ["PUT https://api.postdata.test/api/v1/reports/rep_sample_001", {
        code: 200,
        body: JSON.stringify({ report: updatedReport })
      }]
    ]));

    assert.throws(() => context.updateSavedReportFromSidebar("", "New Title"), /reportId is required/);
    assert.throws(() => context.updateSavedReportFromSidebar("rep_sample_001"), /At least one field/);

    const res = context.updateSavedReportFromSidebar("rep_sample_001", "Updated Leads Title");
    assert.equal(fetchCalls.length, 1);
    const call = fetchCalls[0];
    assert.ok(call);
    assert.equal(call.url, "https://api.postdata.test/api/v1/reports/rep_sample_001");
    assert.equal(call.options.method, "put");

    const sentPayload = JSON.parse(call.options.payload!);
    assert.equal(sentPayload.name, "Updated Leads Title");
    assert.equal(sentPayload.spec, undefined);
    assert.equal(res.name, "Updated Leads Title");
  });

  test("deleteSavedReportFromSidebar removes report", () => {
    const { context, fetchCalls } = createAppsScriptSandbox(new Map([
      ["DELETE https://api.postdata.test/api/v1/reports/rep_sample_001", {
        code: 200,
        body: JSON.stringify({ deleted: true, id: "rep_sample_001" })
      }]
    ]));

    assert.throws(() => context.deleteSavedReportFromSidebar(""), /reportId is required/);

    const res = context.deleteSavedReportFromSidebar("rep_sample_001");
    assert.equal(fetchCalls.length, 1);
    const call = fetchCalls[0];
    assert.ok(call);
    assert.equal(call.url, "https://api.postdata.test/api/v1/reports/rep_sample_001");
    assert.equal(call.options.method, "delete");
    assert.equal(res.deleted, true);
    assert.equal(res.id, "rep_sample_001");
  });

  test("Security Check: Bridge does not expose credentials, passwords, or tokens in report results", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["GET https://api.postdata.test/api/v1/reports?connectionId=conn_pg_01", {
        code: 200,
        body: JSON.stringify({ reports: [sampleStoredReport] })
      }]
    ]));

    const reports = context.listSavedReportsFromSidebar("conn_pg_01");
    const jsonStr = JSON.stringify(reports);

    assert.equal(jsonStr.includes("password"), false);
    assert.equal(jsonStr.includes("secret"), false);
    assert.equal(jsonStr.includes("connectionString"), false);
    assert.equal(jsonStr.includes("mock-google-id-token"), false);
  });
});

describe("Phase P1B: Apps Script PostAI Conversational Bridge Functions", () => {
  const sampleConversation = {
    id: "conv_test_123",
    ownerSubject: "user_123",
    connectionId: "conn_pg_01",
    title: "Leads Exploration",
    state: "IDLE",
    createdAt: "2026-10-06T00:00:00.000Z",
    updatedAt: "2026-10-06T00:00:00.000Z"
  };

  const sampleChatResponse = {
    conversationId: "conv_test_123",
    message: "You have 46 entities including leads, deals, and contacts.",
    toolCalls: [
      {
        id: "tool_1",
        toolName: "discover_schema",
        input: {},
        status: "success",
        executionTimeMs: 45
      }
    ],
    artifacts: [
      {
        id: "art_1",
        conversationId: "conv_test_123",
        type: "SCHEMA",
        title: "Physical Schema: kylas_crm",
        summary: "Discovered 46 tables and 545 columns.",
        data: { tableCount: 46, columnCount: 545 }
      }
    ]
  };

  test("createPostAiConversationFromSidebar validates inputs and creates conversation", () => {
    const { context, fetchCalls } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/postai/conversations", {
        code: 200,
        body: JSON.stringify({ ok: true, conversation: sampleConversation })
      }]
    ]));

    assert.throws(() => context.createPostAiConversationFromSidebar(""), /connectionId is required/);

    const result = context.createPostAiConversationFromSidebar("conn_pg_01", "Leads Exploration");
    assert.equal(fetchCalls.length, 1);
    const call = fetchCalls[0];
    assert.ok(call);
    assert.equal(call.url, "https://api.postdata.test/api/v1/postai/conversations");
    assert.equal(call.options.method, "post");
    assert.equal(call.options.headers?.Authorization, "Bearer mock-google-id-token-xyz");

    const payload = JSON.parse(call.options.payload!);
    assert.equal(payload.connectionId, "conn_pg_01");
    assert.equal(payload.title, "Leads Exploration");
    assert.equal(result.id, "conv_test_123");
  });

  test("listPostAiConversationsFromSidebar lists conversations with connectionId filter", () => {
    const { context, fetchCalls } = createAppsScriptSandbox(new Map([
      ["GET https://api.postdata.test/api/v1/postai/conversations?connectionId=conn_pg_01", {
        code: 200,
        body: JSON.stringify({ ok: true, conversations: [sampleConversation] })
      }]
    ]));

    const result = context.listPostAiConversationsFromSidebar("conn_pg_01");
    assert.equal(fetchCalls.length, 1);
    const call = fetchCalls[0];
    assert.ok(call);
    assert.equal(call.url, "https://api.postdata.test/api/v1/postai/conversations?connectionId=conn_pg_01");
    assert.equal(call.options.method, "get");
    assert.equal(Array.isArray(result), true);
    assert.equal(result.length, 1);
    assert.equal(result[0].id, "conv_test_123");
  });

  test("callPostAiChatFromSidebar sends message and receives structured response", () => {
    const { context, fetchCalls } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/postai/chat", {
        code: 200,
        body: JSON.stringify(sampleChatResponse)
      }]
    ]));

    assert.throws(() => context.callPostAiChatFromSidebar("", "What data do I have?"), /conversationId is required/);
    assert.throws(() => context.callPostAiChatFromSidebar("conv_test_123", ""), /Message cannot be empty/);

    const result = context.callPostAiChatFromSidebar("conv_test_123", "What data do I have?");
    assert.equal(fetchCalls.length, 1);
    const call = fetchCalls[0];
    assert.ok(call);
    assert.equal(call.url, "https://api.postdata.test/api/v1/postai/chat");
    assert.equal(call.options.method, "post");
    assert.equal(call.options.headers?.Authorization, "Bearer mock-google-id-token-xyz");

    const payload = JSON.parse(call.options.payload!);
    assert.equal(payload.conversationId, "conv_test_123");
    assert.equal(payload.message, "What data do I have?");

    assert.equal(result.conversationId, "conv_test_123");
    assert.ok(result.message.includes("46 entities"));
    assert.equal(result.toolCalls.length, 1);
    assert.equal(result.artifacts.length, 1);
  });

  test("Security Check: PostAI bridge never leaks raw database credentials or secrets", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/postai/chat", {
        code: 200,
        body: JSON.stringify(sampleChatResponse)
      }]
    ]));

    const result = context.callPostAiChatFromSidebar("conv_test_123", "Show schema");
    const jsonStr = JSON.stringify(result);

    assert.equal(jsonStr.includes("password"), false);
    assert.equal(jsonStr.includes("secret"), false);
    assert.equal(jsonStr.includes("postgres://"), false);
  });
});

describe("Apps Script PostgreSQL Connection Bridge & Error Regression Tests", () => {
  const validConnForm = {
    host: "postgres.example.com",
    port: 5432,
    database: "app_db",
    username: "app_user",
    password: "secret_db_password_123",
    sslMode: "require",
    displayName: "Production App DB"
  };

  test("testPostgresConnectionFromSidebar and testConnectionFromSidebar alias invoke /api/v1/connections/test and return result", () => {
    const { context, fetchCalls } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/connections/test", {
        code: 200,
        body: JSON.stringify({ ok: true, message: "Connected successfully", serverVersion: "PostgreSQL 16.1", database: "app_db" })
      }]
    ]));

    // Direct name
    const res1 = context.testPostgresConnectionFromSidebar(validConnForm);
    assert.equal(res1.ok, true);
    assert.equal(res1.serverVersion, "PostgreSQL 16.1");
    assert.equal(fetchCalls.length, 1);
    const call1 = fetchCalls[0]!;
    assert.equal(call1.url, "https://api.postdata.test/api/v1/connections/test");
    assert.equal(call1.options.method, "post");
    assert.equal(call1.options.headers?.Authorization, "Bearer mock-google-id-token-xyz");

    // Check payload passed
    const sent1 = JSON.parse(call1.options.payload!);
    assert.equal(sent1.host, "postgres.example.com");
    assert.equal(sent1.port, 5432);
    assert.equal(sent1.database, "app_db");
    assert.equal(sent1.username, "app_user");
    assert.equal(sent1.password, "secret_db_password_123");
    assert.equal(sent1.sslMode, "require");

    // Alias name (Sidebar.html compatibility)
    const res2 = context.testConnectionFromSidebar(validConnForm);
    assert.equal(res2.ok, true);
    assert.equal(fetchCalls.length, 2);
  });

  test("createPostgresConnectionFromSidebar and createConnectionFromSidebar alias invoke /api/v1/connections and return connection metadata", () => {
    const mockCreatedConn = {
      id: "conn_pg_new123",
      displayName: "Production App DB",
      host: "postgres.example.com",
      port: 5432,
      database: "app_db",
      username: "app_user",
      sslMode: "require",
      createdAt: "2026-10-06T00:00:00.000Z"
    };

    const { context, fetchCalls } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/connections", {
        code: 201,
        body: JSON.stringify({ ok: true, connection: mockCreatedConn })
      }]
    ]));

    // Direct name
    const res1 = context.createPostgresConnectionFromSidebar(validConnForm);
    const conn1 = res1.connection || res1;
    assert.equal(conn1.id, "conn_pg_new123");
    assert.equal(conn1.displayName, "Production App DB");
    assert.equal(fetchCalls.length, 1);
    const call1 = fetchCalls[0]!;
    assert.equal(call1.url, "https://api.postdata.test/api/v1/connections");
    assert.equal(call1.options.method, "post");

    // Alias name
    const res2 = context.createConnectionFromSidebar(validConnForm);
    const conn2 = res2.connection || res2;
    assert.equal(conn2.id, "conn_pg_new123");
    assert.equal(fetchCalls.length, 2);
  });

  test("listConnectionsFromSidebar and listPostgresConnectionsFromSidebar fetch connections list", () => {
    const mockList = [
      { id: "conn_1", displayName: "DB 1", host: "h1.com", database: "db1" },
      { id: "conn_2", displayName: "DB 2", host: "h2.com", database: "db2" }
    ];

    const { context, fetchCalls } = createAppsScriptSandbox(new Map([
      ["GET https://api.postdata.test/api/v1/connections", {
        code: 200,
        body: JSON.stringify({ connections: mockList })
      }]
    ]));

    const list1 = context.listConnectionsFromSidebar();
    assert.equal(Array.isArray(list1), true);
    assert.equal(list1.length, 2);
    assert.equal(list1[0].id, "conn_1");
    assert.equal(fetchCalls.length, 1);

    const list2 = context.listPostgresConnectionsFromSidebar();
    assert.equal(list2.length, 2);
    assert.equal(fetchCalls.length, 2);
  });

  test("testPostgresConnectionFromSidebar throws structured error on Cloud Run 401 Unauthorized", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/connections/test", {
        code: 401,
        body: JSON.stringify({ error: "UNAUTHORIZED", message: "Google ID token verification failed." })
      }]
    ]));

    assert.throws(
      () => context.testPostgresConnectionFromSidebar(validConnForm),
      (err: any) => {
        assert.ok(err.message.includes("Google ID token verification failed"));
        return true;
      }
    );
  });

  test("testPostgresConnectionFromSidebar throws structured error on 503 / 504 / timeout", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/connections/test", {
        code: 504,
        body: JSON.stringify({ error: "CONNECTION_TIMEOUT", message: "Database connection timed out after 10000ms." })
      }]
    ]));

    assert.throws(
      () => context.testPostgresConnectionFromSidebar(validConnForm),
      /Database connection timed out/
    );
  });

  test("testPostgresConnectionFromSidebar throws structured error on PostgreSQL authentication failure", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/connections/test", {
        code: 400,
        body: JSON.stringify({
          error: "AUTHENTICATION_FAILED",
          message: "PostgreSQL authentication failed for user app_user."
        })
      }]
    ]));

    assert.throws(
      () => context.testPostgresConnectionFromSidebar(validConnForm),
      /PostgreSQL authentication failed/
    );
  });

  test("testPostgresConnectionFromSidebar throws structured error on DNS resolution failure", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/connections/test", {
        code: 503,
        body: JSON.stringify({
          error: "DNS_ERROR",
          message: "getaddrinfo ENOTFOUND invalid-host.postgres"
        })
      }]
    ]));

    assert.throws(
      () => context.testPostgresConnectionFromSidebar(validConnForm),
      /ENOTFOUND/
    );
  });

  test("fetchPostdata_ handles missing POSTDATA_API_BASE_URL cleanly with AUTH_NOT_CONFIGURED", () => {
    const { context } = createAppsScriptSandbox({
      scriptProperties: { POSTDATA_API_BASE_URL: null }
    });

    assert.throws(
      () => context.testPostgresConnectionFromSidebar(validConnForm),
      /POSTDATA_API_BASE_URL is not configured/
    );
  });

  test("fetchPostdata_ handles missing OIDC token with clear action prompt", () => {
    const { context } = createAppsScriptSandbox({
      identityToken: null
    });

    assert.throws(
      () => context.testPostgresConnectionFromSidebar(validConnForm),
      /Google Identity Token is not available/
    );
  });

  test("fetchPostdata_ catches UrlFetchApp network exceptions and formats clean error", () => {
    const { context } = createAppsScriptSandbox({
      onFetch: () => {
        throw new Error("Exception: Address unavailable: https://api.postdata.test");
      }
    });

    assert.throws(
      () => context.testPostgresConnectionFromSidebar(validConnForm),
      /Network request to Postdata API failed/
    );
  });

  test("Security Check: Password and secrets are never returned in connection metadata", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/connections", {
        code: 201,
        body: JSON.stringify({
          ok: true,
          connection: {
            id: "conn_123",
            displayName: "Production App DB",
            host: "postgres.example.com",
            port: 5432,
            database: "app_db",
            username: "app_user",
            sslMode: "require"
          }
        })
      }]
    ]));

    const res = context.createPostgresConnectionFromSidebar(validConnForm);
    const jsonStr = JSON.stringify(res);
    assert.equal(jsonStr.includes("secret_db_password_123"), false);
    assert.equal(jsonStr.includes("mock-google-id-token-xyz"), false);
  });

  test("deleteConnectionFromSidebar and disconnectPostgresConnectionFromSidebar invoke DELETE /api/v1/connections/:id", () => {
    const { context, fetchCalls } = createAppsScriptSandbox(new Map([
      ["DELETE https://api.postdata.test/api/v1/connections/conn_delete_123", {
        code: 200,
        body: JSON.stringify({ ok: true, message: "Connection deleted." })
      }]
    ]));

    assert.throws(() => context.deleteConnectionFromSidebar(""), /connectionId is required/);

    const res1 = context.deleteConnectionFromSidebar("conn_delete_123");
    assert.equal(res1.ok, true);
    assert.equal(fetchCalls.length, 1);
    const call1 = fetchCalls[0]!;
    assert.equal(call1.url, "https://api.postdata.test/api/v1/connections/conn_delete_123");
    assert.equal(call1.options.method, "delete");
    assert.equal(call1.options.headers?.Authorization, "Bearer mock-google-id-token-xyz");

    // Test alias
    const res2 = context.disconnectPostgresConnectionFromSidebar("conn_delete_123");
    assert.equal(res2.ok, true);
    assert.equal(fetchCalls.length, 2);
  });

  test("deleteConnectionFromSidebar handles 404 gracefully and permits local disconnect", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["DELETE https://api.postdata.test/api/v1/connections/conn_missing_404", {
        code: 404,
        body: JSON.stringify({ error: "NOT_FOUND", message: "The requested endpoint does not exist." })
      }]
    ]));

    const res = context.deleteConnectionFromSidebar("conn_missing_404");
    assert.equal(res.ok, true);
    assert.equal(res.disconnectedLocally, true);
  });
});

describe("Google Sheets Visualization & Chart Creation Bridge Tests", () => {
  const sampleReportData = {
    columns: [
      { name: "source", label: "Lead Source", dataType: "text", semanticType: "category" },
      { name: "count", label: "Lead Count", dataType: "integer", semanticType: "number" }
    ],
    rows: [
      ["Google", 120],
      ["Facebook", 80],
      ["Organic", 60],
      ["Referral", 40]
    ]
  };

  test("1. table visualization creates sheet and data rows with NO chart", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/reports/execute", {
        code: 200,
        body: JSON.stringify(sampleReportData)
      }]
    ]));

    const result = context.createReportSheetFromSidebar({
      connectionId: "conn_123",
      reportSpec: {
        title: "Leads by Source Table",
        chartType: "table"
      }
    });

    assert.equal(result.sheetName, "Report - Leads by Source Table");
    assert.equal(result.rowCount, 4);
    assert.equal(result.chartCreated, false);
    assert.equal(result.chartType, "table");

    const spreadsheet = (context as any).SpreadsheetApp.getActiveSpreadsheet();
    const sheet = spreadsheet.getSheetByName(result.sheetName);
    assert.ok(sheet !== null);
    assert.equal(sheet._getCharts().length, 0, "Table report must not insert any chart");
    assert.equal(sheet._getFrozenRows(), 1);
  });

  test("2. column visualization creates COLUMN chart with first column as domain and header bound", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/reports/execute", {
        code: 200,
        body: JSON.stringify(sampleReportData)
      }]
    ]));

    const result = context.createReportSheetFromSidebar({
      connectionId: "conn_123",
      reportSpec: {
        title: "Leads by Source Column",
        chartType: "column"
      }
    });

    assert.equal(result.chartCreated, true);
    assert.equal(result.chartType, "column");
    assert.equal(result.chartError, null);

    const spreadsheet = (context as any).SpreadsheetApp.getActiveSpreadsheet();
    const sheet = spreadsheet.getSheetByName(result.sheetName);
    assert.ok(sheet !== null);
    const charts = sheet._getCharts();
    assert.equal(charts.length, 1);
    const chart = charts[0];
    assert.equal(chart.chartType, "COLUMN");
    assert.equal(chart.numHeaders, 1);
    assert.equal(chart.options.useFirstColumnAsDomain, true);
    assert.equal(chart.options.title, "Leads by Source Column");
    assert.deepEqual(chart.position, { row: 2, col: 4, ox: 0, oy: 0 });
    // Range is row 1 to row 5 (header + 4 data rows), 2 cols
    assert.equal(chart.range.numRows, 5);
    assert.equal(chart.range.numCols, 2);
  });

  test("3. bar visualization creates BAR chart correctly", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/reports/execute", {
        code: 200,
        body: JSON.stringify(sampleReportData)
      }]
    ]));

    const result = context.createReportSheetFromSidebar({
      connectionId: "conn_123",
      reportSpec: {
        title: "Leads Bar Report",
        chartType: "bar"
      }
    });

    assert.equal(result.chartCreated, true);
    assert.equal(result.chartType, "bar");
    const spreadsheet = (context as any).SpreadsheetApp.getActiveSpreadsheet();
    const sheet = spreadsheet.getSheetByName(result.sheetName);
    const charts = sheet._getCharts();
    assert.equal(charts.length, 1);
    assert.equal(charts[0].chartType, "BAR");
  });

  test("4. line visualization creates LINE chart correctly", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/reports/execute", {
        code: 200,
        body: JSON.stringify(sampleReportData)
      }]
    ]));

    const result = context.createReportSheetFromSidebar({
      connectionId: "conn_123",
      reportSpec: {
        title: "Leads by Month Line",
        chartType: "line"
      }
    });

    assert.equal(result.chartCreated, true);
    assert.equal(result.chartType, "line");
    const spreadsheet = (context as any).SpreadsheetApp.getActiveSpreadsheet();
    const sheet = spreadsheet.getSheetByName(result.sheetName);
    const charts = sheet._getCharts();
    assert.equal(charts.length, 1);
    assert.equal(charts[0].chartType, "LINE");
  });

  test("5. pie visualization creates PIE chart with right-hand legend", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/reports/execute", {
        code: 200,
        body: JSON.stringify(sampleReportData)
      }]
    ]));

    const result = context.createReportSheetFromSidebar({
      connectionId: "conn_123",
      reportSpec: {
        title: "Leads Breakdown Pie",
        chartType: "pie"
      }
    });

    assert.equal(result.chartCreated, true);
    assert.equal(result.chartType, "pie");
    const spreadsheet = (context as any).SpreadsheetApp.getActiveSpreadsheet();
    const sheet = spreadsheet.getSheetByName(result.sheetName);
    const charts = sheet._getCharts();
    assert.equal(charts.length, 1);
    assert.equal(charts[0].chartType, "PIE");
    assert.equal(charts[0].options.legend?.position, "right");
  });

  test("6. donut visualization creates PIE chart with pieHole: 0.4 and right-hand legend", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/reports/execute", {
        code: 200,
        body: JSON.stringify(sampleReportData)
      }]
    ]));

    const result = context.createReportSheetFromSidebar({
      connectionId: "conn_123",
      reportSpec: {
        title: "Leads Distribution Donut",
        chartType: "donut"
      }
    });

    assert.equal(result.chartCreated, true);
    assert.equal(result.chartType, "donut");
    const spreadsheet = (context as any).SpreadsheetApp.getActiveSpreadsheet();
    const sheet = spreadsheet.getSheetByName(result.sheetName);
    const charts = sheet._getCharts();
    assert.equal(charts.length, 1);
    assert.equal(charts[0].chartType, "PIE");
    assert.equal(charts[0].options.pieHole, 0.4);
    assert.equal(charts[0].options.legend?.position, "right");
  });

  test("7. chart creation is idempotent and replaces existing chart on re-execution", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/reports/execute", {
        code: 200,
        body: JSON.stringify(sampleReportData)
      }]
    ]));

    const req = {
      connectionId: "conn_123",
      reportSpec: {
        title: "Leads Idempotent",
        chartType: "column"
      }
    };

    // First run
    const result1 = context.createReportSheetFromSidebar(req);
    const spreadsheet = (context as any).SpreadsheetApp.getActiveSpreadsheet();
    const sheet = spreadsheet.getSheetByName(result1.sheetName);
    assert.equal(sheet._getCharts().length, 1);

    // Second run with updated chart type
    req.reportSpec.chartType = "bar";
    const result2 = context.createReportSheetFromSidebar(req);
    assert.equal(sheet._getCharts().length, 1, "Must replace chart rather than adding duplicate");
    assert.equal(sheet._getCharts()[0].chartType, "BAR");
  });

  test("8. empty result rows handle safely with no chart", () => {
    const { context } = createAppsScriptSandbox(new Map([
      ["POST https://api.postdata.test/api/v1/reports/execute", {
        code: 200,
        body: JSON.stringify({
          columns: [{ name: "source", label: "Source" }, { name: "count", label: "Count" }],
          rows: []
        })
      }]
    ]));

    const result = context.createReportSheetFromSidebar({
      connectionId: "conn_123",
      reportSpec: { title: "Empty Report", chartType: "column" }
    });

    assert.equal(result.rowCount, 0);
    assert.equal(result.chartCreated, false);
    const spreadsheet = (context as any).SpreadsheetApp.getActiveSpreadsheet();
    const sheet = spreadsheet.getSheetByName(result.sheetName);
    assert.equal(sheet._getCharts().length, 0);
  });
});


