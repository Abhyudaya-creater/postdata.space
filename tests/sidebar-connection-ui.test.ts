import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

describe("Sidebar Connection UI State Machine & Error Handling", () => {
  const sidebarPath = path.resolve(process.cwd(), "apps/sheets-addon/Sidebar.html");
  const sidebarHtml = fs.readFileSync(sidebarPath, "utf8");

  const scriptMatch = sidebarHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch && scriptMatch[1], "Sidebar.html must contain a <script> block");
  const scriptContent = scriptMatch[1];

  interface MockElements {
    [id: string]: any;
  }

  function createSidebarConnectionSandbox() {
    const elements: MockElements = {};
    const timers: { id: number; fn: Function; delay: number; cleared: boolean }[] = [];
    let nextTimerId = 1;

    function getElement(id: string) {
      if (!elements[id]) {
        elements[id] = {
          id,
          value: "",
          textContent: "",
          innerHTML: "",
          innerText: "",
          disabled: false,
          style: { display: "none" },
          className: "",
          classList: {
            classes: new Set<string>(),
            toggle: function (cls: string, active: boolean) {
              if (active) this.classes.add(cls);
              else this.classes.delete(cls);
            },
            add: function (cls: string) {
              this.classes.add(cls);
            },
            remove: function (cls: string) {
              this.classes.delete(cls);
            },
            contains: function (cls: string) {
              return this.classes.has(cls);
            }
          },
          appendChild: () => {},
          focus: () => {},
          scrollIntoView: () => {}
        };
      }
      return elements[id];
    }

    let lastRpcCall: { method: string; args: any[] } | null = null;
    let rpcSuccessCb: ((result: any) => void) | null = null;
    let rpcFailureCb: ((err: any) => void) | null = null;

    const mockRun: Record<string, any> = {
      withSuccessHandler: function (cb: any) {
        rpcSuccessCb = cb;
        return this;
      },
      withFailureHandler: function (cb: any) {
        rpcFailureCb = cb;
        return this;
      },
      testConnectionFromSidebar: function (payload: any) {
        lastRpcCall = { method: "testConnectionFromSidebar", args: [payload] };
      },
      createConnectionFromSidebar: function (payload: any) {
        lastRpcCall = { method: "createConnectionFromSidebar", args: [payload] };
      },
      listConnectionsFromSidebar: function () {
        lastRpcCall = { method: "listConnectionsFromSidebar", args: [] };
      },
      deleteConnectionFromSidebar: function (connId: any) {
        lastRpcCall = { method: "deleteConnectionFromSidebar", args: [connId] };
      },
      listSavedReportsFromSidebar: function () {},
      saveReportFromSidebar: function () {},
      getSemanticCatalogFromSidebar: function () {},
      previewPostdataReportFromSidebar: function () {},
      listPostAiConversationsFromSidebar: function () {},
      createPostAiConversationFromSidebar: function () {}
    };

    const sandbox: Record<string, any> = {
      console: console,
      window: {
        onload: null
      },
      setTimeout: (fn: Function, delay: number) => {
        const t = { id: nextTimerId++, fn, delay, cleared: false };
        timers.push(t);
        return t.id;
      },
      clearTimeout: (id: number) => {
        const t = timers.find((item) => item.id === id);
        if (t) t.cleared = true;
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
          appendChild: () => {},
          setAttribute: () => {}
        })
      },
      google: {
        script: {
          run: mockRun
        }
      },
      escapeHtml: (s: any) => String(s || "")
    };

    const context = vm.createContext(sandbox);
    vm.runInContext(
      scriptContent +
      "\n; globalThis.state = state;" +
      "\n; globalThis.ConnectionState = ConnectionState;" +
      "\n; globalThis.setConnectionUiState = setConnectionUiState;" +
      "\n; globalThis.setNotConnectedUiState = setNotConnectedUiState;" +
      "\n; globalThis.formatConnectionError = formatConnectionError;" +
      "\n; globalThis.testConnection = testConnection;" +
      "\n; globalThis.saveAndConnect = saveAndConnect;" +
      "\n; globalThis.checkBackendStatus = checkBackendStatus;" +
      "\n; globalThis.onConnectionCreated = onConnectionCreated;" +
      "\n; globalThis.promptDisconnectDatabase = promptDisconnectDatabase;" +
      "\n; globalThis.closeDisconnectModal = closeDisconnectModal;" +
      "\n; globalThis.confirmDisconnectDatabase = confirmDisconnectDatabase;" +
      "\n; globalThis.openSwitchDatabaseModal = openSwitchDatabaseModal;" +
      "\n; globalThis.closeSwitchDatabaseModal = closeSwitchDatabaseModal;" +
      "\n; globalThis.switchActiveConnection = switchActiveConnection;" +
      "\n; globalThis.showNewConnectionForm = showNewConnectionForm;" +
      "\n; globalThis.cancelNewConnectionForm = cancelNewConnectionForm;",
      context
    );

    return {
      context,
      elements,
      getElement,
      getLastRpcCall: () => lastRpcCall,
      getRpc: () => ({ lastRpcCall, rpcSuccessCb, rpcFailureCb }),
      triggerRpcSuccess: (result: any) => {
        if (rpcSuccessCb) rpcSuccessCb(result);
      },
      triggerRpcFailure: (err: any) => {
        if (rpcFailureCb) rpcFailureCb(err);
      },
      getTimers: () => timers
    };
  }

  test("ConnectionState enum contains all required states", () => {
    const { context } = createSidebarConnectionSandbox();
    assert.ok(context.ConnectionState);
    assert.equal(context.ConnectionState.IDLE, "IDLE");
    assert.equal(context.ConnectionState.TESTING, "TESTING");
    assert.equal(context.ConnectionState.TEST_SUCCESS, "TEST_SUCCESS");
    assert.equal(context.ConnectionState.TEST_ERROR, "TEST_ERROR");
    assert.equal(context.ConnectionState.CONNECTING, "CONNECTING");
    assert.equal(context.ConnectionState.CONNECTED, "CONNECTED");
    assert.equal(context.ConnectionState.CONNECT_ERROR, "CONNECT_ERROR");
  });

  test("setConnectionUiState(TESTING) sets loading labels and disables buttons", () => {
    const { context, elements } = createSidebarConnectionSandbox();
    context.setConnectionUiState(context.ConnectionState.TESTING);

    assert.equal(elements["btnTestConn"].textContent, "Testing...");
    assert.equal(elements["btnTestConn"].disabled, true);
    assert.equal(elements["btnSaveConnect"].disabled, true);
  });

  test("setConnectionUiState(TEST_SUCCESS) restores buttons and displays success alert", () => {
    const { context, elements } = createSidebarConnectionSandbox();
    context.setConnectionUiState(context.ConnectionState.TESTING);
    context.setConnectionUiState(context.ConnectionState.TEST_SUCCESS, { serverVersion: "PostgreSQL 16.1" });

    assert.equal(elements["btnTestConn"].textContent, "Test");
    assert.equal(elements["btnTestConn"].disabled, false);
    assert.equal(elements["btnSaveConnect"].disabled, false);
    assert.equal(elements["alertBox"].style.display, "block");
    assert.ok(elements["alertBox"].textContent.includes("PostgreSQL 16.1"));
  });

  test("setConnectionUiState(TEST_ERROR) restores buttons and displays structured error", () => {
    const { context, elements } = createSidebarConnectionSandbox();
    context.setConnectionUiState(context.ConnectionState.TESTING);
    context.setConnectionUiState(context.ConnectionState.TEST_ERROR, {
      code: "AUTHENTICATION_FAILED",
      message: "PostgreSQL rejected credentials."
    });

    assert.equal(elements["btnTestConn"].textContent, "Test");
    assert.equal(elements["btnTestConn"].disabled, false);
    assert.equal(elements["btnSaveConnect"].disabled, false);
    assert.equal(elements["alertBox"].style.display, "block");
    assert.ok(elements["alertBox"].textContent.includes("AUTHENTICATION_FAILED"));
  });

  test("setConnectionUiState(CONNECTING) sets loading label and disables buttons", () => {
    const { context, elements } = createSidebarConnectionSandbox();
    context.setConnectionUiState(context.ConnectionState.CONNECTING);

    assert.equal(elements["btnSaveConnect"].textContent, "Connecting...");
    assert.equal(elements["btnTestConn"].disabled, true);
    assert.equal(elements["btnSaveConnect"].disabled, true);
  });

  test("setConnectionUiState(CONNECTED) restores buttons and updates status badge", () => {
    const { context, elements } = createSidebarConnectionSandbox();
    context.setConnectionUiState(context.ConnectionState.CONNECTING);
    context.setConnectionUiState(context.ConnectionState.CONNECTED, { message: "Connection saved" });

    assert.equal(elements["btnSaveConnect"].textContent, "Connect");
    assert.equal(elements["btnTestConn"].disabled, false);
    assert.equal(elements["btnSaveConnect"].disabled, false);
    assert.equal(elements["connectionBadge"].textContent, "Connected");
  });

  test("setConnectionUiState(CONNECT_ERROR) restores buttons and displays structured error", () => {
    const { context, elements } = createSidebarConnectionSandbox();
    context.setConnectionUiState(context.ConnectionState.CONNECTING);
    context.setConnectionUiState(context.ConnectionState.CONNECT_ERROR, {
      code: "CONNECTION_TIMEOUT",
      message: "PostgreSQL server did not respond within 10000ms."
    });

    assert.equal(elements["btnSaveConnect"].textContent, "Connect");
    assert.equal(elements["btnTestConn"].disabled, false);
    assert.equal(elements["btnSaveConnect"].disabled, false);
    assert.equal(elements["alertBox"].style.display, "block");
    assert.ok(elements["alertBox"].textContent.includes("CONNECTION_TIMEOUT"));
  });

  test("formatConnectionError parses known error codes into user-friendly diagnostic messages", () => {
    const { context } = createSidebarConnectionSandbox();

    const timeoutErr = context.formatConnectionError({ message: "Database connection timed out" });
    assert.ok(timeoutErr.includes("CONNECTION_TIMEOUT"));

    const authErr = context.formatConnectionError({ message: "password authentication failed for user crm_app" });
    assert.ok(authErr.includes("AUTHENTICATION_FAILED"));

    const dnsErr = context.formatConnectionError({ message: "getaddrinfo ENOTFOUND invalid.host" });
    assert.ok(dnsErr.includes("DNS_ERROR"));

    const refErr = context.formatConnectionError({ message: "connect ECONNREFUSED 127.0.0.1:5432" });
    assert.ok(refErr.includes("CONNECTION_REFUSED"));

    const tlsErr = context.formatConnectionError({ message: "SSL connection error CERT_HAS_EXPIRED" });
    assert.ok(tlsErr.includes("TLS_ERROR"));

    const oidcErr = context.formatConnectionError({ message: "Failed to obtain Google identity token" });
    assert.ok(oidcErr.includes("OIDC_AUTH_ERROR"));
  });

  test("testConnection flow with failure callback restores UI state completely", () => {
    const env = createSidebarConnectionSandbox();
    // Populate form fields
    env.getElement("dbHost").value = "db.example.com";
    env.getElement("dbPort").value = "5432";
    env.getElement("dbDatabase").value = "crm";
    env.getElement("dbUsername").value = "user";
    env.getElement("dbPassword").value = "pass";
    env.getElement("dbSslMode").value = "require";

    env.context.testConnection();

    // UI should be in TESTING state
    assert.equal(env.getElement("btnTestConn").textContent, "Testing...");
    assert.equal(env.getElement("btnTestConn").disabled, true);

    // Simulate Apps Script / Cloud Run failure callback
    env.triggerRpcFailure(new Error("Connection timed out"));

    // UI must NEVER remain stuck in Testing...
    assert.equal(env.getElement("btnTestConn").textContent, "Test");
    assert.equal(env.getElement("btnTestConn").disabled, false);
    assert.equal(env.getElement("btnSaveConnect").disabled, false);
    assert.equal(env.getElement("alertBox").style.display, "block");
    assert.ok(env.getElement("alertBox").textContent.includes("CONNECTION_TIMEOUT"));
  });

  test("saveAndConnect flow with failure callback restores UI state completely", () => {
    const env = createSidebarConnectionSandbox();
    // Populate form fields
    env.getElement("dbHost").value = "db.example.com";
    env.getElement("dbPort").value = "5432";
    env.getElement("dbDatabase").value = "crm";
    env.getElement("dbUsername").value = "user";
    env.getElement("dbPassword").value = "pass";
    env.getElement("dbSslMode").value = "require";

    env.context.saveAndConnect();

    // UI should be in CONNECTING state
    assert.equal(env.getElement("btnSaveConnect").textContent, "Connecting...");
    assert.equal(env.getElement("btnSaveConnect").disabled, true);

    // Simulate Apps Script / Cloud Run failure callback
    env.triggerRpcFailure(new Error("password authentication failed for user user"));

    // UI must NEVER remain stuck in Connecting...
    assert.equal(env.getElement("btnSaveConnect").textContent, "Connect");
    assert.equal(env.getElement("btnTestConn").disabled, false);
    assert.equal(env.getElement("btnSaveConnect").disabled, false);
    assert.equal(env.getElement("alertBox").style.display, "block");
    assert.ok(env.getElement("alertBox").textContent.includes("AUTHENTICATION_FAILED"));
  });

  test("Watchdog timer fires and rescues UI if google.script.run hangs indefinitely", () => {
    const env = createSidebarConnectionSandbox();
    env.getElement("dbHost").value = "db.example.com";
    env.getElement("dbPort").value = "5432";
    env.getElement("dbDatabase").value = "crm";
    env.getElement("dbUsername").value = "user";
    env.getElement("dbPassword").value = "pass";
    env.getElement("dbSslMode").value = "require";

    env.context.testConnection();

    assert.equal(env.getElement("btnTestConn").textContent, "Testing...");
    const timers = env.getTimers();
    assert.ok(timers.length > 0);
    const watchdog = timers[timers.length - 1]!;
    assert.ok(watchdog);
    assert.equal(watchdog.delay, 30000);

    // Fire the watchdog timer callback
    watchdog.fn();

    // UI must be rescued to TEST_ERROR
    assert.equal(env.getElement("btnTestConn").textContent, "Test");
    assert.equal(env.getElement("btnTestConn").disabled, false);
    assert.equal(env.getElement("btnSaveConnect").disabled, false);
    assert.equal(env.getElement("alertBox").style.display, "block");
    assert.ok(env.getElement("alertBox").textContent.includes("CLIENT_TIMEOUT"));
  });

  describe("Disconnect & Switch PostgreSQL Database UI Workflow", () => {
    const sampleConnA = {
      id: "conn_pg_001",
      name: "crm_db",
      database: "crm_db",
      host: "db1.example.com",
      port: 5432,
      username: "crm_user",
      sslMode: "require"
    };

    const sampleConnB = {
      id: "conn_pg_002",
      name: "analytics_db",
      database: "analytics_db",
      host: "db2.example.com",
      port: 5432,
      username: "analytics_user",
      sslMode: "require"
    };

    test("1. onConnectionCreated populates connected card, host/port info, and enables tabs", () => {
      const env = createSidebarConnectionSandbox();
      env.context.onConnectionCreated(sampleConnA);

      assert.equal(env.context.state.connectionId, "conn_pg_001");
      assert.equal(env.getElement("connectionBadge").textContent, "Connected");
      assert.equal(env.getElement("connectedDbName").textContent, "crm_db");
      assert.ok(env.getElement("connectedHostPort").textContent.includes("db1.example.com:5432"));
      assert.equal(env.getElement("connectionFormSection").style.display, "none");
      assert.equal(env.getElement("connectedSection").style.display, "block");
      assert.equal(env.getElement("mainNavTabs").style.display, "flex");
    });

    test("2. promptDisconnectDatabase opens confirmation modal with safe messaging", () => {
      const env = createSidebarConnectionSandbox();
      env.context.onConnectionCreated(sampleConnA);

      env.context.promptDisconnectDatabase();
      assert.equal(env.getElement("disconnectModal").style.display, "flex");
    });

    test("3. confirmDisconnectDatabase triggers server-side deletion and resets UI state to Not Connected", () => {
      const env = createSidebarConnectionSandbox();
      env.context.onConnectionCreated(sampleConnA);
      env.context.state.postAiConversationId = "conv_123";
      env.context.state.selectedEntityId = "lead";

      env.context.confirmDisconnectDatabase();

      const lastRpc = env.getLastRpcCall();
      assert.ok(lastRpc);
      assert.equal(lastRpc.method, "deleteConnectionFromSidebar");
      assert.equal(lastRpc.args[0], "conn_pg_001");

      // Simulate successful server response
      env.triggerRpcSuccess({ ok: true });

      assert.equal(env.context.state.connectionId, "");
      assert.equal(env.context.state.connectionInfo, null);
      assert.equal(env.context.state.catalog, null);
      assert.equal(env.context.state.postAiConversationId, "");
      assert.equal(env.context.state.selectedEntityId, "");
      assert.equal(env.getElement("connectionBadge").textContent, "Not Connected");
      assert.equal(env.getElement("connectionFormSection").style.display, "block");
      assert.equal(env.getElement("connectedSection").style.display, "none");
      assert.equal(env.getElement("mainNavTabs").style.display, "none");
      assert.equal(env.getElement("disconnectModal").style.display, "none");
      assert.equal(env.getElement("dbPassword").value, "");
    });

    test("4. openSwitchDatabaseModal requests saved connections and renders switch items", () => {
      const env = createSidebarConnectionSandbox();
      env.context.onConnectionCreated(sampleConnA);

      env.context.openSwitchDatabaseModal();
      assert.equal(env.getElement("switchDbModal").style.display, "flex");

      const lastRpc = env.getLastRpcCall();
      assert.ok(lastRpc);
      assert.equal(lastRpc.method, "listConnectionsFromSidebar");

      // Trigger success with 2 connections
      env.triggerRpcSuccess([sampleConnA, sampleConnB]);

      assert.equal(env.context.state.savedConnections.length, 2);
      const listHtml = env.getElement("switchDbList").innerHTML;
      assert.ok(listHtml.includes("crm_db"));
      assert.ok(listHtml.includes("analytics_db"));
      assert.ok(listHtml.includes("ACTIVE"));
    });

    test("5. switchActiveConnection seamlessly switches active connection and resets session context", () => {
      const env = createSidebarConnectionSandbox();
      env.context.onConnectionCreated(sampleConnA);
      env.context.state.savedConnections = [sampleConnA, sampleConnB];
      env.context.state.postAiConversationId = "conv_from_conn_a";
      env.context.state.selectedEntityId = "lead";

      env.context.switchActiveConnection("conn_pg_002");

      assert.equal(env.context.state.connectionId, "conn_pg_002");
      assert.equal(env.context.state.connectionInfo.database, "analytics_db");
      assert.equal(env.getElement("connectedDbName").textContent, "analytics_db");
      // Old conversation & builder entity should be cleanly reset
      assert.equal(env.context.state.postAiConversationId, "");
      assert.equal(env.context.state.selectedEntityId, "");
      assert.equal(env.getElement("alertBox").style.display, "block");
      assert.ok(env.getElement("alertBox").textContent.includes("Switched to database"));
    });

    test("6. showNewConnectionForm displays connection form with empty password without deleting active connection", () => {
      const env = createSidebarConnectionSandbox();
      env.context.onConnectionCreated(sampleConnA);

      env.context.showNewConnectionForm();

      assert.equal(env.getElement("connectionFormSection").style.display, "block");
      assert.equal(env.getElement("dbPassword").value, "");
      assert.equal(env.getElement("btnCancelNewConn").style.display, "inline-flex");
      assert.equal(env.context.state.connectionId, "conn_pg_001", "Existing connection must remain active while entering form");

      // Clicking cancel returns to active connected view
      env.context.cancelNewConnectionForm();
      assert.equal(env.getElement("connectedSection").style.display, "block");
      assert.equal(env.getElement("connectionFormSection").style.display, "none");
    });
  });
});
