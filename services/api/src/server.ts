import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { health } from "./health.js";
import {
  authenticateRequest,
  handleCreateConnection,
  handleQueryReport,
  handleTestConnection,
  readJsonBody,
} from "./routes.js";

const port = Number(process.env.PORT ?? "8080");

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.end(JSON.stringify(body));
}

function requestPath(request: IncomingMessage): string {
  return new URL(request.url ?? "/", "http://postdata.local").pathname;
}

async function handleProtected(
  request: IncomingMessage,
  response: ServerResponse,
  handler: (body: unknown, user: NonNullable<Awaited<ReturnType<typeof authenticateRequest>> extends infer R ? R : never>) => Promise<{status:number;body:unknown}>,
): Promise<void> {
  const auth = await authenticateRequest(request);
  if (!auth.authenticated) {
    sendJson(response, auth.status, { error: auth.error, message: auth.message });
    return;
  }

  try {
    const body = await readJsonBody(request);
    const result = await handler(body, auth.user);
    sendJson(response, result.status, result.body);
  } catch (error: unknown) {
    sendJson(response, 400, {
      error: "INVALID_REQUEST",
      message: error instanceof Error ? error.message : "Invalid request body.",
    });
  }
}

const server = createServer((request, response) => {
  const path = requestPath(request);

  if (request.method === "GET" && path === "/health") {
    sendJson(response, 200, health(process.env.POSTDATA_VERSION ?? "0.1.0"));
    return;
  }

  if (request.method === "POST" && path === "/api/v1/connections/test") {
    void handleProtected(request, response, async (body) => handleTestConnection(body));
    return;
  }

  if (request.method === "POST" && path === "/api/v1/connections") {
    void handleProtected(request, response, async (body, user) => handleCreateConnection(body, user));
    return;
  }

  if (request.method === "POST" && path === "/api/v1/reports/query") {
    void handleProtected(request, response, async (body, user) => handleQueryReport(body, user));
    return;
  }

  if (request.method === "GET" && path === "/") {
    sendJson(response, 200, {
      service: "postdata-api",
      status: "ok",
      endpoints: [
        "/health",
        "POST /api/v1/connections/test",
        "POST /api/v1/connections",
        "POST /api/v1/reports/query",
      ],
      auth: "Google OIDC ID token required for protected endpoints",
    });
    return;
  }

  sendJson(response, 404, { error: "NOT_FOUND", message: "The requested endpoint does not exist." });
});

server.listen(port, "0.0.0.0", () => {
  console.log(JSON.stringify({ event: "server_started", service: "postdata-api", port }));
});
