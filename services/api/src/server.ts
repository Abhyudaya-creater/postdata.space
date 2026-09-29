import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { health } from "./health.js";
import { authorizeApiRequest, handleQueryReport, handleTestConnection, readJsonBody } from "./routes.js";

const port = Number(process.env.PORT ?? "8080");

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.end(JSON.stringify(body));
}

function requestPath(request: IncomingMessage): string {
  return new URL(request.url ?? "/", "http://postdata.local").pathname;
}

const server = createServer((request, response) => {
  const path = requestPath(request);

  if (request.method === "GET" && path === "/health") {
    sendJson(response, 200, health(process.env.POSTDATA_VERSION ?? "0.1.0"));
    return;
  }

  if (request.method === "POST" && path === "/api/v1/reports/query") {
    const authorization = authorizeApiRequest(request);
    if (!authorization.authorized) {
      sendJson(response, authorization.status, authorization.body);
      return;
    }
    void readJsonBody(request)
      .then(handleQueryReport)
      .then((result) => sendJson(response, result.status, result.body))
      .catch((error: unknown) => sendJson(response, 400, { error: "INVALID_REQUEST", message: error instanceof Error ? error.message : "Invalid request body." }));
    return;
  }

  if (request.method === "POST" && path === "/api/v1/connections/test") {
    const authorization = authorizeApiRequest(request);
    if (!authorization.authorized) {
      sendJson(response, authorization.status, authorization.body);
      return;
    }
    void readJsonBody(request)
      .then(handleTestConnection)
      .then((result) => sendJson(response, result.status, result.body))
      .catch((error: unknown) => sendJson(response, 400, { error: "INVALID_REQUEST", message: error instanceof Error ? error.message : "Invalid request body." }));
    return;
  }

  if (request.method === "GET" && path === "/") {
    sendJson(response, 200, {
      service: "postdata-api",
      status: "ok",
      endpoints: ["/health", "POST /api/v1/connections/test", "POST /api/v1/reports/query"],
      auth: "Bearer token required for protected endpoints",
    });
    return;
  }

  sendJson(response, 404, { error: "NOT_FOUND", message: "The requested endpoint does not exist." });
});

server.listen(port, "0.0.0.0", () => {
  console.log(JSON.stringify({ event: "server_started", service: "postdata-api", port }));
});
