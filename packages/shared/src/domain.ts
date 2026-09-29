export type ConnectorType = "postgresql";

export type ConnectionId = string & { readonly __brand: "ConnectionId" };

export type ReportId = string & { readonly __brand: "ReportId" };

export type QueryPreviewRequest = {
  connectionId: ConnectionId;
  sql: string;
  maxRows?: number;
};

export type QueryPreviewResponse = {
  columns: Array<{ name: string; type: string }>;
  rows: unknown[][];
  truncated: boolean;
};

export * from "./discovery.js";
export * from "./semantic.js";
export * from "./reporting.js";
