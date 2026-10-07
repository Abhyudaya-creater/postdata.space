import type { SchemaCatalog } from "./discovery.js";
import type { SemanticCatalog } from "./semantic.js";
import type { ReportFilter, ReportPreviewResult, ReportExecutionResult } from "./reporting.js";
import type { ReportSpec, RecommendedChartType, MeasureAggregation, TimeGrain } from "./ai.js";

/**
 * PostAI Lifecycle State Machine
 */
export type PostAIState =
  | "IDLE"
  | "UNDERSTANDING"
  | "DISCOVERING"
  | "PLANNING"
  | "AWAITING_APPROVAL"
  | "EXECUTING"
  | "VALIDATING"
  | "COMPLETED"
  | "FAILED";

/**
 * Supported analytical artifact types produced by PostAI
 */
export type PostAIArtifactType =
  | "SCHEMA"
  | "SEMANTIC_MODEL"
  | "DATA_MODEL"
  | "REPORT"
  | "DASHBOARD"
  | "TRANSFORMATION_PLAN"
  | "DATA_QUALITY_REPORT"
  | "INSIGHT";

/**
 * Strongly typed PostAI Artifact container
 */
export type PostAIArtifact<T = unknown> = {
  id: string;
  conversationId: string;
  stepId?: string | undefined;
  type: PostAIArtifactType;
  title: string;
  summary: string;
  data: T;
  createdAt: string;
  metadata?: Record<string, unknown> | undefined;
};

/**
 * Message participant roles
 */
export type PostAIMessageSender = "user" | "assistant" | "system" | "tool";

/**
 * Recorded tool call invocation within a message or execution step
 */
export type PostAIToolCall = {
  id: string;
  toolName: string;
  input: Record<string, unknown>;
  status: "pending" | "executing" | "success" | "error";
  output?: unknown;
  error?: string | undefined;
  executionTimeMs?: number | undefined;
};

/**
 * PostAI Conversational Message
 */
export type PostAIMessage = {
  id: string;
  conversationId: string;
  sender: PostAIMessageSender;
  content: string;
  createdAt: string;
  toolCalls?: PostAIToolCall[] | undefined;
  artifacts?: PostAIArtifact[] | undefined;
  metadata?: Record<string, unknown> | undefined;
};

/**
 * Approval status for human-in-the-loop validation
 */
export type PostAIApprovalStatus = "pending" | "approved" | "rejected";

/**
 * Human-in-the-loop approval record
 */
export type PostAIApproval = {
  id: string;
  planId: string;
  stepId?: string | undefined;
  requestedAt: string;
  status: PostAIApprovalStatus;
  approvedBy?: string | undefined;
  resolvedAt?: string | undefined;
  reason?: string | undefined;
};

/**
 * Execution state of an individual step in a PostAIPlan
 */
export type PostAIStepState =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "skipped"
  | "awaiting_approval";

/**
 * Individual analytical execution step
 */
export type PostAIStep = {
  id: string;
  stepNumber: number;
  title: string;
  description: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  dependencies: string[];
  state: PostAIStepState;
  requiresApproval: boolean;
  result?: unknown;
  error?: string | undefined;
  artifactIds?: string[] | undefined;
  startedAt?: string | undefined;
  completedAt?: string | undefined;
};

/**
 * Lifecycle state of a multi-step analytical plan
 */
export type PostAIPlanState =
  | "draft"
  | "awaiting_approval"
  | "approved"
  | "in_progress"
  | "completed"
  | "failed"
  | "rejected";

/**
 * Declarative analytical execution plan (DAG of steps)
 */
export type PostAIPlan = {
  id: string;
  conversationId: string;
  title: string;
  goal: string;
  state: PostAIPlanState;
  steps: PostAIStep[];
  createdAt: string;
  updatedAt: string;
  approval?: PostAIApproval | undefined;
};

/**
 * Structured log entry for plan execution diagnostics
 */
export type PostAIExecutionLog = {
  timestamp: string;
  level: "info" | "warn" | "error";
  message: string;
  stepId?: string | undefined;
  toolName?: string | undefined;
  details?: unknown;
};

/**
 * Active or historical plan execution record
 */
export type PostAIExecution = {
  id: string;
  planId: string;
  conversationId: string;
  state: PostAIState;
  startedAt: string;
  completedAt?: string | undefined;
  currentStepId?: string | undefined;
  logs: PostAIExecutionLog[];
};

/**
 * PostAI Conversation workspace session
 */
export type PostAIConversation = {
  id: string;
  ownerSubject: string;
  connectionId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  state: PostAIState;
  currentPlanId?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
};

/**
 * Tool category taxonomy
 */
export type PostAIToolCategory =
  | "discovery"
  | "semantic"
  | "reporting"
  | "sheets"
  | "analytics";

/**
 * Declarative Tool contract definition
 */
export type PostAIToolDefinition = {
  name: string;
  description: string;
  category: PostAIToolCategory;
  parameters: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[] | undefined;
  };
  requiresApproval: boolean;
};

/**
 * Result returned by a PostAI tool execution
 */
export type PostAIToolResult = {
  ok: boolean;
  data?: unknown;
  error?: string | undefined;
  message?: string | undefined;
  artifacts?: PostAIArtifact[] | undefined;
};

/**
 * Dashboard Widget specification for DASHBOARD artifacts
 */
export type PostAIDashboardWidget = {
  id: string;
  title: string;
  type: "chart" | "kpi" | "table";
  reportSpec: ReportSpec;
  gridPosition: {
    row: number;
    col: number;
    width: number;
    height: number;
  };
  refreshIntervalMinutes?: number | undefined;
};

/**
 * Multi-widget Dashboard Specification artifact data payload
 */
export type PostAIDashboardSpec = {
  id: string;
  title: string;
  description?: string | undefined;
  connectionId: string;
  widgets: PostAIDashboardWidget[];
  createdAt: string;
  updatedAt: string;
};

/**
 * Specific artifact payload shapes
 */
export type SchemaArtifactData = {
  database: string;
  schema: SchemaCatalog;
  tableCount: number;
  columnCount: number;
};

export type SemanticModelArtifactData = {
  database: string;
  catalog: SemanticCatalog;
  entityCount: number;
  relationshipCount: number;
};

export type ReportArtifactData = {
  reportSpec: ReportSpec;
  previewResult?: ReportPreviewResult | undefined;
  executionResult?: ReportExecutionResult | undefined;
  renderedSql?: string | undefined;
};

export type InsightArtifactData = {
  headline: string;
  summary: string;
  keyFindings: string[];
  metrics: Array<{ label: string; value: string | number; change?: string | undefined }>;
  recommendations: string[];
};

export type TransformationPlanArtifactData = {
  goal: string;
  sourceEntities: string[];
  targetSchema: string;
  steps: Array<{ order: number; operation: string; description: string }>;
};

export type DataQualityReportArtifactData = {
  connectionId: string;
  evaluatedAt: string;
  completenessScore: number;
  anomaliesDetected: number;
  issues: Array<{ entity: string; column: string; issueType: string; severity: "low" | "medium" | "high" }>;
};
