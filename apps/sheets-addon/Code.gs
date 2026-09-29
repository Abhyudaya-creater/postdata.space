const POSTDATA_API_BASE_URL = PropertiesService.getScriptProperties()
  .getProperty("POSTDATA_API_BASE_URL");

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Postdata")
    .addItem("Open Postdata", "showSidebar")
    .addSeparator()
    .addItem("Check API", "checkPostdataApi")
    .addToUi();
}

function showSidebar() {
  const template = HtmlService.createTemplateFromFile("Sidebar");
  template.apiBaseUrl = POSTDATA_API_BASE_URL || "";
  SpreadsheetApp.getUi().showSidebar(
    template.evaluate().setTitle("Postdata")
  );
}

function checkPostdataApi() {
  if (!POSTDATA_API_BASE_URL) {
    SpreadsheetApp.getUi().alert(
      "Postdata API URL is not configured. Set POSTDATA_API_BASE_URL in Script Properties."
    );
    return;
  }

  const response = UrlFetchApp.fetch(
    POSTDATA_API_BASE_URL.replace(/\/$/, "") + "/health",
    {
      method: "get",
      muteHttpExceptions: true,
    }
  );

  SpreadsheetApp.getUi().alert(
    "Postdata API: HTTP " + response.getResponseCode()
  );
}
