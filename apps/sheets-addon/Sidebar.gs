function checkPostdataApiFromSidebar() {
  if (!POSTDATA_API_BASE_URL) {
    throw new Error("POSTDATA_API_BASE_URL is not configured.");
  }

  const response = UrlFetchApp.fetch(
    POSTDATA_API_BASE_URL.replace(/\/$/, "") + "/health",
    { method: "get", muteHttpExceptions: true }
  );

  const code = response.getResponseCode();
  if (code < 200 || code >= 300) {
    throw new Error("Postdata API returned HTTP " + code);
  }

  return "Postdata API is reachable.";
}
