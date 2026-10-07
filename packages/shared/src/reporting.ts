import type { Cardinality, FieldSensitivity } from "./discovery.js";
import type { SemanticType } from "./semantic.js";
import type { MeasureAggregation, TimeGrain, ReportSpec } from "./ai.js";

export type ReportFilterOperator =
  | "equals"
  | "not_equals"
  | "greater_than"
  | "greater_than_or_equal"
  | "less_than"
  | "less_than_or_equal"
  | "between"
  | "in"
  | "not_in"
  | "contains"
  | "starts_with"
  | "is_null"
  | "is_not_null";

export type ReportFilter = {
  fieldId: string;
  relationshipPathId?: string | undefined;
  operator: ReportFilterOperator;
  values: Array<string | number | boolean | null>;
};

export type ReportSort = {
  fieldId: string;
  relationshipPathId?: string | undefined;
  direction: "asc" | "desc";
};

export type ReportSelectedField = {
  fieldId: string;
  alias?: string | undefined;
  relationshipPathId?: string | undefined;
  aggregation?: MeasureAggregation | undefined;
  timeGrain?: TimeGrain | undefined;
};

export type ReportDefinition = {
  id: string;
  name: string;
  version: "1.0.0";
  rootEntityId: string;
  selectedFields: ReportSelectedField[];
  filters?: ReportFilter[] | undefined;
  sorting?: ReportSort[] | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
};

export type QueryPlanJoinPredicate = {
  leftTableAlias: string;
  leftColumn: string;
  rightTableAlias: string;
  rightColumn: string;
};

export type QueryPlanJoin = {
  table: string;
  schema: string;
  alias: string;
  joinType: "LEFT" | "INNER";
  on: QueryPlanJoinPredicate[];
  entityId: string;
  relationshipPathId: string;
};

export type QueryPlanSelect = {
  fieldId: string;
  displayName: string;
  columnAlias: string;
  tableAlias: string;
  columnName: string;
  dataType: string;
  semanticType: SemanticType;
  aggregation?: MeasureAggregation | undefined;
  timeGrain?: TimeGrain | undefined;
};

export type QueryPlanCondition = {
  tableAlias: string;
  columnName: string;
  operator: ReportFilterOperator;
  paramIndexes: number[];
};

export type QueryPlanGroupBy = {
  tableAlias: string;
  columnName: string;
  timeGrain?: TimeGrain | undefined;
};

export type QueryPlanOrderBy = {
  tableAlias?: string | undefined;
  columnName?: string | undefined;
  columnAlias?: string | undefined;
  direction: "ASC" | "DESC";
};

export type QueryPlanCte = {
  alias: string;
  sourceSchema: string;
  sourceTable: string;
  joinColumn: string;
  foreignJoinColumn: string;
  selects: Array<{
    columnName: string;
    alias: string;
    aggregation?: MeasureAggregation | undefined;
  }>;
};

export type QueryPlan = {
  rootTable: {
    schema: string;
    table: string;
    alias: string;
    entityId: string;
  };
  ctes?: QueryPlanCte[] | undefined;
  joins: QueryPlanJoin[];
  selects: QueryPlanSelect[];
  where: QueryPlanCondition[];
  groupBy?: QueryPlanGroupBy[] | undefined;
  orderBy: QueryPlanOrderBy[];
  limit: number;
  offset?: number | undefined;
  parameters: unknown[];
};

export type ReportPreviewColumn = {
  name: string;
  label: string;
  dataType: string;
  semanticType: SemanticType;
  fieldId: string;
};

export type ReportPreviewResult = {
  columns: ReportPreviewColumn[];
  rows: unknown[][];
  truncated: boolean;
  totalRowsReturned: number;
  executionTimeMs: number;
  queryPlanSummary: {
    rootEntityId: string;
    joinedEntities: string[];
    filterCount: number;
    sortCount: number;
    renderedSql: string;
  };
};

export type ReportExecutionColumn = {
  name: string; // The display name / header label for the column (alias ?? displayName)
  fieldId: string;
  dataType: string;
  semanticType: SemanticType;
};

export type ReportExecutionResult = {
  columns: ReportExecutionColumn[];
  rows: unknown[][];
  truncated: boolean;
  totalRowsReturned: number;
  executionTimeMs: number;
};

export type ReportExecutionRequest = {
  connectionId: string;
  reportDefinition: ReportDefinition;
};

export type ReportPreviewRequest = {
  connectionId: string;
  reportDefinition: ReportDefinition;
};

export type StoredReport = {
  id: string;
  ownerSubject: string;
  connectionId: string;
  name: string;
  spec: ReportSpec;
  createdAt: string;
  updatedAt: string;
};

export type CreateStoredReportInput = {
  connectionId: string;
  name: string;
  spec: ReportSpec;
};

export type UpdateStoredReportInput = {
  name?: string | undefined;
  spec?: ReportSpec | undefined;
};
