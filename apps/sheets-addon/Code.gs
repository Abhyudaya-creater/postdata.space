function getPostdataConfig_() {
  const props = PropertiesService.getScriptProperties();
  return {
    baseUrl: (props.getProperty("POSTDATA_API_BASE_URL") || "").replace(/\/$/, "")
  };
}

function onOpen(e) {
  SpreadsheetApp.getUi()
    .createAddonMenu()
    .addItem("Open Postdata", "showSidebar")
    .addSeparator()
    .addItem("Check API", "checkPostdataApi")
    .addToUi();
}

function onInstall(e) {
  onOpen(e);
}

function showSidebar() {
  const template = HtmlService.createTemplateFromFile("Sidebar");
  template.apiBaseUrl = getPostdataConfig_().baseUrl;
  SpreadsheetApp.getUi().showSidebar(template.evaluate().setTitle("Postdata"));
}

function checkPostdataApi() {
  const config = getPostdataConfig_();
  if (!config.baseUrl) {
    const errorMsg = "Set POSTDATA_API_BASE_URL in Script Properties.";
    console.log(JSON.stringify({ error: "MISSING_CONFIG", message: errorMsg }));
    try {
      SpreadsheetApp.getUi().alert(errorMsg);
    } catch (_) {}
    return;
  }

  const response = fetchPostdata_("/health", "get");
  const status = response.getResponseCode();
  const body = response.getContentText();

  console.log(JSON.stringify({
    status: status,
    body: body
  }));

  try {
    SpreadsheetApp.getUi().alert("Postdata API: HTTP " + status);
  } catch (_) {
    // Standalone Apps Script editor execution has no UI context; console.log above outputs the diagnostic result.
  }
}

function checkPostdataApiFromSidebar() {
  const config = getPostdataConfig_();
  if (!config.baseUrl) throw new Error("POSTDATA_API_BASE_URL is not configured.");

  const response = fetchPostdata_("/health", "get");
  const code = response.getResponseCode();
  if (code < 200 || code >= 300) throw new Error("Postdata API returned HTTP " + code);
  return "Postdata API is reachable.";
}

function listConnectionsFromSidebar() {
  console.log(JSON.stringify({ event: "list_connections_start", timestamp: new Date().toISOString() }));
  const response = fetchPostdata_("/api/v1/connections", "get");
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    console.error(JSON.stringify({ event: "list_connections_failed", statusCode: code, error: body.error }));
    throw new Error(body.message || body.error || "Failed to list connections.");
  }

  const connections = Array.isArray(body) ? body : (Array.isArray(body.connections) ? body.connections : []);
  console.log(JSON.stringify({ event: "list_connections_success", count: connections.length }));
  return connections;
}

function listPostgresConnectionsFromSidebar() {
  return listConnectionsFromSidebar();
}

function testPostgresConnectionFromSidebar(connectionInput) {
  if (!connectionInput || typeof connectionInput !== "object") {
    throw new Error("Invalid database connection details.");
  }

  // Safe diagnostic log (never log password)
  console.log(JSON.stringify({
    event: "test_connection_start",
    host: connectionInput.host,
    port: connectionInput.port,
    database: connectionInput.database,
    username: connectionInput.username,
    ssl: Boolean(connectionInput.ssl),
    timestamp: new Date().toISOString()
  }));

  const response = fetchPostdata_("/api/v1/connections/test", "post", connectionInput);
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    const errorDetails = Array.isArray(body.details) && body.details.length
      ? body.details.join("; ")
      : "";
    const errorMsg = errorDetails || body.message || body.error || "PostgreSQL connection test failed.";
    console.error(JSON.stringify({
      event: "test_connection_failed",
      statusCode: code,
      errorCode: body.error || "TEST_FAILED",
      errorMessage: errorMsg
    }));
    throw new Error(errorMsg);
  }

  console.log(JSON.stringify({
    event: "test_connection_success",
    database: body.database || connectionInput.database,
    serverVersion: body.serverVersion
  }));
  return body;
}

function testConnectionFromSidebar(connectionInput) {
  return testPostgresConnectionFromSidebar(connectionInput);
}

function createPostgresConnectionFromSidebar(connectionInput) {
  if (!connectionInput || typeof connectionInput !== "object") {
    throw new Error("Invalid database connection details.");
  }

  console.log(JSON.stringify({
    event: "create_connection_start",
    host: connectionInput.host,
    port: connectionInput.port,
    database: connectionInput.database,
    username: connectionInput.username,
    ssl: Boolean(connectionInput.ssl),
    timestamp: new Date().toISOString()
  }));

  const response = fetchPostdata_("/api/v1/connections", "post", connectionInput);
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    const errorDetails = Array.isArray(body.details) && body.details.length
      ? body.details.join("; ")
      : "";
    const errorMsg = errorDetails || body.message || body.error || "Failed to create PostgreSQL connection.";
    console.error(JSON.stringify({
      event: "create_connection_failed",
      statusCode: code,
      errorCode: body.error || "CREATE_FAILED",
      errorMessage: errorMsg
    }));
    throw new Error(errorMsg);
  }

  console.log(JSON.stringify({
    event: "create_connection_success",
    connectionId: body.id || body.connectionId,
    database: body.database || connectionInput.database
  }));
  return body;
}

function createConnectionFromSidebar(connectionInput) {
  return createPostgresConnectionFromSidebar(connectionInput);
}

function deleteConnectionFromSidebar(connectionId) {
  if (!connectionId || !String(connectionId).trim()) {
    throw new Error("connectionId is required.");
  }

  console.log(JSON.stringify({
    event: "delete_connection_start",
    connectionId: String(connectionId).trim(),
    timestamp: new Date().toISOString()
  }));

  const response = fetchPostdata_("/api/v1/connections/" + encodeURIComponent(String(connectionId).trim()), "delete");
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    if (code === 404) {
      console.warn(JSON.stringify({
        event: "delete_connection_warn_404",
        connectionId: connectionId,
        message: "Endpoint or connection not found on backend (404); proceeding with local disconnect."
      }));
      return { ok: true, disconnectedLocally: true };
    }
    const errorMsg = body.message || body.error || "Failed to disconnect database.";
    console.error(JSON.stringify({
      event: "delete_connection_failed",
      connectionId: connectionId,
      statusCode: code,
      error: errorMsg
    }));
    throw new Error(errorMsg);
  }

  console.log(JSON.stringify({
    event: "delete_connection_success",
    connectionId: connectionId
  }));
  return body;
}

function disconnectPostgresConnectionFromSidebar(connectionId) {
  return deleteConnectionFromSidebar(connectionId);
}

function getSemanticCatalogFromSidebar(connectionId) {
  if (!connectionId) throw new Error("connectionId is required.");
  const response = fetchPostdata_("/api/v1/semantic/catalog?connectionId=" + encodeURIComponent(connectionId), "get");
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    throw new Error(body.message || body.error || "Failed to load semantic catalog.");
  }

  return body;
}

function previewPostdataReportFromSidebar(request) {
  if (!request || typeof request !== "object") throw new Error("Invalid preview request.");
  const response = fetchPostdata_("/api/v1/reports/preview", "post", request);
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    let errorMsg = body.message || body.error || "Report preview failed.";
    if (Array.isArray(body.details) && body.details.length) {
      const details = body.details.map(function(d) {
        return d.message || d.field || JSON.stringify(d);
      }).join("; ");
      errorMsg += " (" + details + ")";
    }
    throw new Error(errorMsg);
  }

  return body;
}

function executePostdataReportFromSidebar(request) {
  if (!request || typeof request !== "object") throw new Error("Invalid execute request.");
  const response = fetchPostdata_("/api/v1/reports/execute", "post", request);
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    let errorMsg = body.message || body.error || "Report execution failed.";
    if (Array.isArray(body.details) && body.details.length) {
      const details = body.details.map(function(d) {
        return d.message || d.field || JSON.stringify(d);
      }).join("; ");
      errorMsg += " (" + details + ")";
    }
    throw new Error(errorMsg);
  }

  return body;
}

function executeAndWritePostdataReportFromSidebar(sheetName, request) {
  const report = executePostdataReportFromSidebar(request);
  return writeReportToSheetFromSidebar(sheetName, report);
}

function createReportSheetFromSidebar(request, customTitle) {
  const report = executePostdataReportFromSidebar(request);

  if (!report || !Array.isArray(report.columns) || !Array.isArray(report.rows)) {
    throw new Error("Invalid report response.");
  }

  const spec = request.reportSpec || request.reportDefinition || {};
  const baseTitle = customTitle || spec.title || spec.name || "Custom Report";
  const targetSheetName = sanitizeSheetName_("Report - " + baseTitle);

  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = spreadsheet.getSheetByName(targetSheetName);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(targetSheetName);
  } else {
    sheet.clearContents();
  }

  const headers = report.columns.map(function(column) { return column.label || column.name; });
  if (headers.length) {
    var headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setValues([headers]);
    headerRange.setFontWeight("bold");
    headerRange.setBackground("#f8f9fa");
    sheet.setFrozenRows(1);
  }

  if (report.rows.length && headers.length) {
    sheet.getRange(2, 1, report.rows.length, headers.length).setValues(
      report.rows.map(function(row) {
        return headers.map(function(_, index) {
          const value = row[index];
          if (value === null || value === undefined) return "";
          if (typeof value === "object") return JSON.stringify(value);
          return value;
        });
      })
    );
  }

  // Create native chart if chartType is not table
  var chartCreated = false;
  var chartError = null;
  var chartType = (spec.chartType || "table").toLowerCase();

  if (chartType !== "table" && headers.length >= 2 && report.rows.length > 0) {
    try {
      createOrUpdateReportChart_(sheet, chartType, baseTitle, headers.length, report.rows.length);
      chartCreated = true;
    } catch (chartErr) {
      chartError = chartErr && chartErr.message ? chartErr.message : String(chartErr);
      console.error(JSON.stringify({
        event: "chart_creation_failed",
        reportTitle: baseTitle,
        sheetName: sheet.getName(),
        chartType: chartType,
        error: chartError
      }));
    }
  }

  return {
    sheetName: sheet.getName(),
    rowCount: report.rows.length,
    truncated: Boolean(report.truncated),
    chartCreated: chartCreated,
    chartType: chartType,
    chartError: chartError
  };
}

/**
 * Creates or updates a native Google Sheets chart for the generated report data.
 * Supports Column, Bar, Line, Pie, and Donut visualizations with 1st column as category domain.
 */
function createOrUpdateReportChart_(sheet, chartType, baseTitle, colCount, rowCount) {
  if (!sheet || !chartType || chartType === "table" || colCount < 2 || rowCount < 1) {
    return false;
  }

  var normalizedType = String(chartType).trim().toLowerCase();

  // 1. Clear existing charts in this sheet for idempotency
  try {
    var existingCharts = sheet.getCharts();
    if (existingCharts && existingCharts.length) {
      for (var i = 0; i < existingCharts.length; i++) {
        sheet.removeChart(existingCharts[i]);
      }
    }
  } catch (clearErr) {
    console.warn("createOrUpdateReportChart_: Note on clearing charts: " + (clearErr && clearErr.message ? clearErr.message : clearErr));
  }

  // 2. Data range includes header row (row 1) through rowCount + 1
  var dataRange = sheet.getRange(1, 1, rowCount + 1, colCount);
  var a1Notation = dataRange.getA1Notation ? dataRange.getA1Notation() : ("A1:" + String.fromCharCode(64 + colCount) + (rowCount + 1));

  // 3. Safe diagnostic logging (no credentials or sensitive tokens)
  console.log(JSON.stringify({
    event: "chart_creation_started",
    reportTitle: baseTitle,
    sheetName: sheet.getName(),
    chartType: normalizedType,
    rowCount: rowCount,
    colCount: colCount,
    dataRangeA1: a1Notation,
    timestamp: new Date().toISOString()
  }));

  var gasChartType;
  var isDonut = false;

  var ChartTypeEnum = (typeof SpreadsheetApp !== "undefined" && SpreadsheetApp.ChartType)
    ? SpreadsheetApp.ChartType
    : (typeof Charts !== "undefined" && Charts.ChartType ? Charts.ChartType : {});

  if (normalizedType === "column") {
    gasChartType = ChartTypeEnum.COLUMN || "COLUMN";
  } else if (normalizedType === "bar") {
    gasChartType = ChartTypeEnum.BAR || "BAR";
  } else if (normalizedType === "line") {
    gasChartType = ChartTypeEnum.LINE || "LINE";
  } else if (normalizedType === "pie") {
    gasChartType = ChartTypeEnum.PIE || "PIE";
  } else if (normalizedType === "donut" || normalizedType === "doughnut") {
    gasChartType = ChartTypeEnum.PIE || "PIE";
    isDonut = true;
  } else {
    throw new Error("Unsupported chart type: " + chartType);
  }

  // 4. Build chart with proper category/value orientation and header binding
  var chartBuilder = sheet.newChart()
    .setChartType(gasChartType)
    .addRange(dataRange)
    .setNumHeaders(1)
    .setOption("title", baseTitle || "Report Visualization")
    .setOption("useFirstColumnAsDomain", true)
    .setPosition(2, colCount + 2, 0, 0);

  if (isDonut) {
    chartBuilder.setOption("pieHole", 0.4);
  }

  if (normalizedType === "pie" || isDonut) {
    chartBuilder.setOption("legend", { position: "right" });
  }

  var chart = chartBuilder.build();
  sheet.insertChart(chart);

  console.log(JSON.stringify({
    event: "chart_creation_completed",
    reportTitle: baseTitle,
    sheetName: sheet.getName(),
    chartType: normalizedType,
    dataRangeA1: a1Notation,
    isDonut: isDonut,
    timestamp: new Date().toISOString()
  }));

  return true;
}

function queryPostdataReportFromSidebar(request) {
  if (!request || typeof request !== "object") throw new Error("Invalid report request.");
  const config = getPostdataConfig_();
  if (!config.baseUrl) throw new Error("POSTDATA_API_BASE_URL is not configured.");

  const response = fetchPostdata_("/api/v1/reports/query", "post", request);
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    throw new Error(body.message || body.error || "Postdata report query failed.");
  }

  return body;
}

function writeReportToSheetFromSidebar(sheetName, report) {
  if (!report || !Array.isArray(report.columns) || !Array.isArray(report.rows)) {
    throw new Error("Invalid report response.");
  }

  const name = String(sheetName || "Postdata Report").trim() || "Postdata Report";
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = spreadsheet.getSheetByName(name);
  if (!sheet) sheet = spreadsheet.insertSheet(name);

  sheet.clearContents();

  const headers = report.columns.map(function(column) { return column.label || column.name; });
  if (headers.length) sheet.getRange(1, 1, 1, headers.length).setValues([headers]);

  if (report.rows.length && headers.length) {
    sheet.getRange(2, 1, report.rows.length, headers.length).setValues(
      report.rows.map(function(row) {
        return headers.map(function(_, index) {
          const value = row[index];
          if (value === null || value === undefined) return "";
          if (typeof value === "object") return JSON.stringify(value);
          return value;
        });
      })
    );
  }

  if (headers.length) sheet.setFrozenRows(1);
  return {
    sheetName: sheet.getName(),
    rowCount: report.rows.length,
    truncated: Boolean(report.truncated),
  };
}

function fetchPostdata_(path, method, body) {
  const config = getPostdataConfig_();
  if (!config.baseUrl) {
    console.warn("fetchPostdata_: POSTDATA_API_BASE_URL is not configured.");
    throw new Error("POSTDATA_API_BASE_URL is not configured in Script Properties.");
  }

  var idToken = "";
  try {
    idToken = ScriptApp.getIdentityToken() || "";
  } catch (tokenErr) {
    console.error("fetchPostdata_: Failed to get Google identity token: " + (tokenErr && tokenErr.message ? tokenErr.message : tokenErr));
    throw new Error("Could not acquire Google Identity Token. Please ensure openid scope is authorized.");
  }

  if (!idToken && path !== "/health") {
    console.warn("fetchPostdata_: ScriptApp.getIdentityToken() returned empty token.");
    throw new Error("Google Identity Token is not available. Please reopen the add-on.");
  }

  const options = {
    method: method,
    muteHttpExceptions: true,
    headers: {}
  };

  if (idToken) {
    options.headers["Authorization"] = "Bearer " + idToken;
  }

  if (body !== undefined) {
    options.contentType = "application/json";
    options.payload = JSON.stringify(body);
  }

  var startTime = new Date().getTime();
  var url = config.baseUrl + path;

  // Safe diagnostic log (never log passwords or authorization header)
  console.log(JSON.stringify({
    event: "fetch_start",
    method: method,
    path: path,
    timestamp: new Date().toISOString()
  }));

  var response;
  try {
    response = UrlFetchApp.fetch(url, options);
  } catch (fetchErr) {
    var elapsedMs = new Date().getTime() - startTime;
    console.error(JSON.stringify({
      event: "fetch_network_error",
      method: method,
      path: path,
      elapsedMs: elapsedMs,
      error: fetchErr && fetchErr.message ? fetchErr.message : String(fetchErr)
    }));
    throw new Error("Network request to Postdata API failed: " + (fetchErr && fetchErr.message ? fetchErr.message : "Connection failed."));
  }

  var elapsedMs = new Date().getTime() - startTime;
  var code = response.getResponseCode();
  console.log(JSON.stringify({
    event: "fetch_complete",
    method: method,
    path: path,
    statusCode: code,
    elapsedMs: elapsedMs
  }));

  return response;
}

function parseJson_(text) {
  if (!text || !text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch (_) {
    throw new Error("Postdata API returned an invalid JSON response.");
  }
}

/**
 * Phase 3C: AI Analyst Bridge Functions
 */

function getAiRecommendationsFromSidebar(connectionId, maxRecommendations) {
  if (!connectionId) throw new Error("connectionId is required.");
  const payload = {
    connectionId: connectionId,
    maxRecommendations: Number(maxRecommendations) || 6
  };
  const response = fetchPostdata_("/api/v1/ai/recommend", "post", payload);
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    throw new Error(body.message || body.error || "Failed to generate AI report recommendations.");
  }

  return body;
}

function queryAiReportFromSidebar(connectionId, prompt) {
  if (!connectionId) throw new Error("connectionId is required.");
  if (!prompt || !String(prompt).trim()) throw new Error("Prompt is required.");
  const payload = {
    connectionId: connectionId,
    prompt: String(prompt).trim()
  };
  const response = fetchPostdata_("/api/v1/ai/query", "post", payload);
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    throw new Error(body.message || body.error || "AI could not generate a report for this request.");
  }

  return body;
}

function previewAiReportFromSidebar(connectionId, reportSpec) {
  if (!connectionId) throw new Error("connectionId is required.");
  if (!reportSpec || typeof reportSpec !== "object") throw new Error("Invalid report specification.");
  const payload = {
    connectionId: connectionId,
    reportSpec: reportSpec
  };
  const response = fetchPostdata_("/api/v1/reports/preview", "post", payload);
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    let errorMsg = body.message || body.error || "AI report preview failed.";
    if (Array.isArray(body.details) && body.details.length) {
      const details = body.details.map(function(d) {
        return d.message || d.field || JSON.stringify(d);
      }).join("; ");
      errorMsg += " (" + details + ")";
    }
    throw new Error(errorMsg);
  }

  return body;
}

function executeAiReportFromSidebar(connectionId, reportSpec) {
  if (!connectionId) throw new Error("connectionId is required.");
  if (!reportSpec || typeof reportSpec !== "object") throw new Error("Invalid report specification.");
  const payload = {
    connectionId: connectionId,
    reportSpec: reportSpec
  };
  const response = fetchPostdata_("/api/v1/reports/execute", "post", payload);
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    let errorMsg = body.message || body.error || "AI report execution failed.";
    if (Array.isArray(body.details) && body.details.length) {
      const details = body.details.map(function(d) {
        return d.message || d.field || JSON.stringify(d);
      }).join("; ");
      errorMsg += " (" + details + ")";
    }
    throw new Error(errorMsg);
  }

  return body;
}

function sanitizeSheetName_(name) {
  var clean = String(name || "Report").replace(/[\\\/?:*\[\]]/g, "_").trim();
  if (clean.length > 30) {
    clean = clean.substring(0, 30).trim();
  }
  return clean || "Report";
}

function createAiReportSheetFromSidebar(connectionId, reportSpec, customTitle) {
  const report = executeAiReportFromSidebar(connectionId, reportSpec);

  if (!report || !Array.isArray(report.columns) || !Array.isArray(report.rows)) {
    throw new Error("Invalid report response.");
  }

  const baseTitle = customTitle || reportSpec.title || "AI Report";
  const targetSheetName = sanitizeSheetName_("AI - " + baseTitle);

  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = spreadsheet.getSheetByName(targetSheetName);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(targetSheetName);
  } else {
    sheet.clearContents();
  }

  const headers = report.columns.map(function(column) { return column.label || column.name; });
  if (headers.length) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  }

  if (report.rows.length && headers.length) {
    sheet.getRange(2, 1, report.rows.length, headers.length).setValues(
      report.rows.map(function(row) {
        return headers.map(function(_, index) {
          const value = row[index];
          if (value === null || value === undefined) return "";
          if (typeof value === "object") return JSON.stringify(value);
          return value;
        });
      })
    );
  }

  // Create chart if chartType is not table
  var chartCreated = false;
  var chartType = (reportSpec.chartType || "table").toLowerCase();
  if (chartType !== "table" && headers.length >= 2 && report.rows.length > 0) {
    try {
      createOrUpdateReportChart_(sheet, chartType, baseTitle, headers.length, report.rows.length);
      chartCreated = true;
    } catch (chartErr) {
      console.log("Chart creation failed: " + (chartErr && chartErr.message ? chartErr.message : chartErr));
    }
  }

  return {
    sheetName: sheet.getName(),
    rowCount: report.rows.length,
    truncated: Boolean(report.truncated),
    chartCreated: chartCreated,
    chartType: chartType
  };
}

/**
 * Phase D: Report Builder Saved Reports Bridge Functions
 */

function listSavedReportsFromSidebar(connectionId) {
  var path = "/api/v1/reports";
  if (connectionId && String(connectionId).trim()) {
    path += "?connectionId=" + encodeURIComponent(String(connectionId).trim());
  }

  const response = fetchPostdata_(path, "get");
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    throw new Error(body.message || body.error || "Failed to list saved reports.");
  }

  return Array.isArray(body.reports) ? body.reports : [];
}

function saveReportFromSidebar(connectionId, name, reportSpec) {
  if (!connectionId || !String(connectionId).trim()) {
    throw new Error("connectionId is required.");
  }
  if (!name || !String(name).trim()) {
    throw new Error("Report name is required.");
  }
  if (!reportSpec || typeof reportSpec !== "object") {
    throw new Error("Invalid report specification.");
  }

  const payload = {
    connectionId: String(connectionId).trim(),
    name: String(name).trim(),
    spec: reportSpec
  };

  const response = fetchPostdata_("/api/v1/reports", "post", payload);
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    var errorMsg = body.message || body.error || "Failed to save report.";
    if (Array.isArray(body.details) && body.details.length) {
      var details = body.details.map(function(d) {
        return d.message || d.field || JSON.stringify(d);
      }).join("; ");
      errorMsg += " (" + details + ")";
    }
    throw new Error(errorMsg);
  }

  return body.report || body;
}

function getSavedReportFromSidebar(reportId) {
  if (!reportId || !String(reportId).trim()) {
    throw new Error("reportId is required.");
  }

  const response = fetchPostdata_("/api/v1/reports/" + encodeURIComponent(String(reportId).trim()), "get");
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    throw new Error(body.message || body.error || "Failed to load saved report.");
  }

  return body.report || body;
}

function updateSavedReportFromSidebar(reportId, name, reportSpec) {
  if (!reportId || !String(reportId).trim()) {
    throw new Error("reportId is required.");
  }

  const payload = {};
  if (name !== undefined && name !== null) {
    var trimmedName = String(name).trim();
    if (!trimmedName) throw new Error("Report name cannot be empty.");
    payload.name = trimmedName;
  }
  if (reportSpec !== undefined && reportSpec !== null) {
    if (typeof reportSpec !== "object") throw new Error("Invalid report specification.");
    payload.spec = reportSpec;
  }

  if (Object.keys(payload).length === 0) {
    throw new Error("At least one field (name or reportSpec) must be provided to update.");
  }

  const response = fetchPostdata_("/api/v1/reports/" + encodeURIComponent(String(reportId).trim()), "put", payload);
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    var errorMsg = body.message || body.error || "Failed to update report.";
    if (Array.isArray(body.details) && body.details.length) {
      var details = body.details.map(function(d) {
        return d.message || d.field || JSON.stringify(d);
      }).join("; ");
      errorMsg += " (" + details + ")";
    }
    throw new Error(errorMsg);
  }

  return body.report || body;
}

function deleteSavedReportFromSidebar(reportId) {
  if (!reportId || !String(reportId).trim()) {
    throw new Error("reportId is required.");
  }

  const response = fetchPostdata_("/api/v1/reports/" + encodeURIComponent(String(reportId).trim()), "delete");
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    throw new Error(body.message || body.error || "Failed to delete saved report.");
  }

  return body;
}

/**
 * Phase P1B: PostAI Conversational Bridge Functions
 */

function createPostAiConversationFromSidebar(connectionId, title) {
  if (!connectionId || !String(connectionId).trim()) {
    throw new Error("connectionId is required.");
  }

  const payload = {
    connectionId: String(connectionId).trim(),
    title: title ? String(title).trim() : "Data Conversation"
  };

  const response = fetchPostdata_("/api/v1/postai/conversations", "post", payload);
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    throw new Error(body.message || body.error || "Failed to create PostAI conversation.");
  }

  return body.conversation || body;
}

function listPostAiConversationsFromSidebar(connectionId) {
  var path = "/api/v1/postai/conversations";
  if (connectionId && String(connectionId).trim()) {
    path += "?connectionId=" + encodeURIComponent(String(connectionId).trim());
  }

  const response = fetchPostdata_(path, "get");
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    throw new Error(body.message || body.error || "Failed to list PostAI conversations.");
  }

  return Array.isArray(body.conversations) ? body.conversations : [];
}

function callPostAiChatFromSidebar(conversationId, message) {
  if (!conversationId || !String(conversationId).trim()) {
    throw new Error("conversationId is required.");
  }
  if (!message || !String(message).trim()) {
    throw new Error("Message cannot be empty.");
  }

  const payload = {
    conversationId: String(conversationId).trim(),
    message: String(message).trim()
  };

  const response = fetchPostdata_("/api/v1/postai/chat", "post", payload);
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    var errorMsg = body.message || body.error || "PostAI request failed.";
    if (Array.isArray(body.details) && body.details.length) {
      var details = body.details.map(function(d) {
        return d.message || d.field || JSON.stringify(d);
      }).join("; ");
      errorMsg += " (" + details + ")";
    }
    throw new Error(errorMsg);
  }

  return body;
}


