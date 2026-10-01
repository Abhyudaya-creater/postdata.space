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

function testPostgresConnectionFromSidebar(connectionInput) {
  if (!connectionInput || typeof connectionInput !== "object") {
    throw new Error("Invalid database connection details.");
  }
  const response = fetchPostdata_("/api/v1/connections/test", "post", connectionInput);
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    const errorDetails = Array.isArray(body.details) && body.details.length
      ? body.details.join("; ")
      : "";
    throw new Error(errorDetails || body.message || body.error || "PostgreSQL connection test failed.");
  }

  return body;
}

function createPostgresConnectionFromSidebar(connectionInput) {
  if (!connectionInput || typeof connectionInput !== "object") {
    throw new Error("Invalid database connection details.");
  }
  const response = fetchPostdata_("/api/v1/connections", "post", connectionInput);
  const code = response.getResponseCode();
  const body = parseJson_(response.getContentText());

  if (code < 200 || code >= 300) {
    const errorDetails = Array.isArray(body.details) && body.details.length
      ? body.details.join("; ")
      : "";
    throw new Error(errorDetails || body.message || body.error || "Failed to create PostgreSQL connection.");
  }

  return body;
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
  if (!config.baseUrl) throw new Error("POSTDATA_API_BASE_URL is not configured.");

  const options = {
    method: method,
    muteHttpExceptions: true,
    headers: {
      Authorization: "Bearer " + ScriptApp.getIdentityToken()
    }
  };

  if (body !== undefined) {
    options.contentType = "application/json";
    options.payload = JSON.stringify(body);
  }

  return UrlFetchApp.fetch(config.baseUrl + path, options);
}

function parseJson_(text) {
  try {
    return JSON.parse(text);
  } catch (_) {
    throw new Error("Postdata API returned an invalid JSON response.");
  }
}
