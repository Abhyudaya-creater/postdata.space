import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { health } from "./health.js";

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

  if (request.method === "GET" && path === "/") {
    sendJson(response, 200, {
      service: "postdata-api",
      status: "ok",
      endpoints: ["/health"],
    });
    return;
  }

  sendJson(response, 404, {
    error: "NOT_FOUND",
    message: "The requested endpoint does not exist.",
  });
});

server.listen(port, "0.0.0.0", () => {
  console.log(JSON.stringify({
    event: "server_started",
    service: "postdata-api",
    port,
  }));
});
