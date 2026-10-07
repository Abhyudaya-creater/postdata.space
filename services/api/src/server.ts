import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { health } from "./health.js";
import {
  authenticateRequest,
  handleCreateConnection,
  handleDeleteConnection,
  handleExecuteReport,
  handleGetDiscoveryCatalog,
  handleGetSemanticCatalog,
  handleListConnections,
  handlePostDiscoveryCatalog,
  handlePostSemanticCatalog,
  handlePreviewReport,
  handleQueryReport,
  handleTestConnection,
  handleAiRecommend,
  handleAiQuery,
  handleCreateReport,
  handleListReports,
  handleGetReport,
  handleUpdateReport,
  handleDeleteReport,
  handlePostAiChat,
  handleCreatePostAiConversation,
  handleListPostAiConversations,
  readJsonBody,
} from "./routes.js";
import type { AuthenticatedUser } from "./auth.js";

const port = Number(process.env.PORT ?? "8080");

type ProtectedHandler = (
  body: unknown,
  user: AuthenticatedUser,
) => Promise<{ status: number; body: unknown }>;

type ProtectedGetHandler = (
  query: URLSearchParams,
  user: AuthenticatedUser,
) => Promise<{ status: number; body: unknown }>;

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.end(JSON.stringify(body));
}

function requestUrl(request: IncomingMessage): URL {
  return new URL(request.url ?? "/", "http://postdata.local");
}

function requestPath(request: IncomingMessage): string {
  return requestUrl(request).pathname;
}

async function handleProtected(
  request: IncomingMessage,
  response: ServerResponse,
  handler: ProtectedHandler,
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

async function handleProtectedGet(
  request: IncomingMessage,
  response: ServerResponse,
  handler: ProtectedGetHandler,
): Promise<void> {
  const auth = await authenticateRequest(request);
  if (!auth.authenticated) {
    sendJson(response, auth.status, { error: auth.error, message: auth.message });
    return;
  }

  try {
    const url = requestUrl(request);
    const result = await handler(url.searchParams, auth.user);
    sendJson(response, result.status, result.body);
  } catch (error: unknown) {
    sendJson(response, 400, {
      error: "INVALID_REQUEST",
      message: error instanceof Error ? error.message : "Invalid request.",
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
    void handleProtected(request, response, handleCreateConnection);
    return;
  }

  if (request.method === "GET" && path === "/api/v1/connections") {
    void handleProtectedGet(request, response, async (_query, user) => handleListConnections(user));
    return;
  }

  const connectionIdMatch = path.match(/^\/api\/v1\/connections\/([a-zA-Z0-9_-]+)$/);
  const matchedConnectionId = connectionIdMatch?.[1];
  if (matchedConnectionId && !["test"].includes(matchedConnectionId)) {
    const connectionId = matchedConnectionId;
    if (request.method === "DELETE") {
      void handleProtected(request, response, (_body, user) => handleDeleteConnection(connectionId, user));
      return;
    }
  }

  if (request.method === "POST" && path === "/api/v1/reports/query") {
    void handleProtected(request, response, handleQueryReport);
    return;
  }

  if (request.method === "POST" && path === "/api/v1/reports/preview") {
    void handleProtected(request, response, handlePreviewReport);
    return;
  }

  if (request.method === "POST" && path === "/api/v1/reports/execute") {
    void handleProtected(request, response, handleExecuteReport);
    return;
  }

  if (request.method === "GET" && path === "/api/v1/reports") {
    void handleProtectedGet(request, response, (query, user) => handleListReports(query, user));
    return;
  }

  if (request.method === "POST" && path === "/api/v1/reports") {
    void handleProtected(request, response, handleCreateReport);
    return;
  }

  const reportIdMatch = path.match(/^\/api\/v1\/reports\/([a-zA-Z0-9_-]+)$/);
  const matchedReportId = reportIdMatch?.[1];
  if (matchedReportId && !["query", "preview", "execute"].includes(matchedReportId)) {
    const reportId = matchedReportId;
    if (request.method === "GET") {
      void handleProtectedGet(request, response, (_query, user) => handleGetReport(reportId, user));
      return;
    }
    if (request.method === "PUT") {
      void handleProtected(request, response, (body, user) => handleUpdateReport(reportId, body, user));
      return;
    }
    if (request.method === "DELETE") {
      void handleProtected(request, response, (_body, user) => handleDeleteReport(reportId, user));
      return;
    }
  }

  if (request.method === "GET" && path === "/api/v1/discovery/catalog") {
    void handleProtectedGet(request, response, handleGetDiscoveryCatalog);
    return;
  }

  if (request.method === "POST" && path === "/api/v1/discovery/catalog") {
    void handleProtected(request, response, handlePostDiscoveryCatalog);
    return;
  }

  if (request.method === "GET" && path === "/api/v1/semantic/catalog") {
    void handleProtectedGet(request, response, handleGetSemanticCatalog);
    return;
  }

  if (request.method === "POST" && path === "/api/v1/semantic/catalog") {
    void handleProtected(request, response, handlePostSemanticCatalog);
    return;
  }

  if (request.method === "POST" && path === "/api/v1/ai/recommend") {
    void handleProtected(request, response, handleAiRecommend);
    return;
  }

  if (request.method === "POST" && path === "/api/v1/ai/query") {
    void handleProtected(request, response, handleAiQuery);
    return;
  }

  if (request.method === "POST" && path === "/api/v1/postai/chat") {
    void handleProtected(request, response, handlePostAiChat);
    return;
  }

  if (request.method === "POST" && path === "/api/v1/postai/conversations") {
    void handleProtected(request, response, handleCreatePostAiConversation);
    return;
  }

  if (request.method === "GET" && path === "/api/v1/postai/conversations") {
    void handleProtectedGet(request, response, handleListPostAiConversations);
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
        "GET /api/v1/connections",
        "DELETE /api/v1/connections/:id",
        "GET /api/v1/reports",
        "POST /api/v1/reports",
        "GET /api/v1/reports/:id",
        "PUT /api/v1/reports/:id",
        "DELETE /api/v1/reports/:id",
        "POST /api/v1/reports/query",
        "POST /api/v1/reports/preview",
        "POST /api/v1/reports/execute",
        "GET /api/v1/discovery/catalog",
        "POST /api/v1/discovery/catalog",
        "GET /api/v1/semantic/catalog",
        "POST /api/v1/semantic/catalog",
        "POST /api/v1/ai/recommend",
        "POST /api/v1/ai/query",
        "POST /api/v1/postai/chat",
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
