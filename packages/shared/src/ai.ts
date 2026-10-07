import type { ReportFilter } from "./reporting.js";

export type MeasureAggregation =
  | "count"
  | "count_distinct"
  | "sum"
  | "avg"
  | "min"
  | "max";

export type TimeGrain =
  | "day"
  | "week"
  | "month"
  | "quarter"
  | "year";

export type RecommendedChartType =
  | "table"
  | "bar"
  | "column"
  | "line"
  | "pie"
  | "donut";

export type ReportSpecDimension = {
  fieldId: string;
  alias?: string | undefined;
  relationshipPathId?: string | undefined;
};

export type ReportSpecMeasure = {
  fieldId: string;
  aggregation: MeasureAggregation;
  alias: string;
  relationshipPathId?: string | undefined;
};

export type ReportSpecTimeDimension = {
  fieldId: string;
  grain: TimeGrain;
  alias?: string | undefined;
  relationshipPathId?: string | undefined;
};

export type ReportSpecSort = {
  fieldId?: string | undefined;
  alias?: string | undefined;
  direction: "asc" | "desc";
};

export type ReportSpec = {
  id: string;
  title: string;
  description: string;
  primaryEntityId: string;
  dimensions?: ReportSpecDimension[] | undefined;
  measures: ReportSpecMeasure[];
  timeDimension?: ReportSpecTimeDimension | undefined;
  filters?: ReportFilter[] | undefined;
  sorting?: ReportSpecSort[] | undefined;
  limit?: number | undefined;
  chartType: RecommendedChartType;
  confidenceReason?: string | undefined;
};

export type ProfileDimension = {
  id: string;
  name: string;
  label: string;
  semanticType: string;
};

export type ProfileMeasure = {
  id: string;
  name: string;
  label: string;
  semanticType: string;
};

export type ProfileTimeField = {
  id: string;
  name: string;
  label: string;
};

export type ProfileRelationship = {
  pathId: string;
  toEntityId: string;
  label: string;
};

export type EntityProfile = {
  entityId: string;
  label: string;
  category: string;
  dimensions: ProfileDimension[];
  measures: ProfileMeasure[];
  timeFields: ProfileTimeField[];
  relationships: ProfileRelationship[];
};

export type SemanticProfile = {
  database: string;
  entities: EntityProfile[];
};
