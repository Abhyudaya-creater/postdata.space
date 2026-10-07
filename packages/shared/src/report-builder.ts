import type {
  MeasureAggregation,
  RecommendedChartType,
  ReportSpec,
  ReportSpecDimension,
  ReportSpecMeasure,
  ReportSpecTimeDimension,
  ReportSpecSort,
  TimeGrain,
} from "./ai.js";
import type { ReportFilter, ReportSort } from "./reporting.js";
import type {
  SemanticCatalog,
  SemanticEntity,
  SemanticField,
  SemanticRelationshipPath,
  SemanticRelationshipStep,
  SemanticType,
} from "./semantic.js";

export type BuilderFieldCategory = "dimension" | "measure" | "time";

export type BuilderField = {
  fieldId: string;
  displayName: string;
  entityId: string;
  entityName: string;
  dataType: string;
  semanticType: SemanticType;
  category: BuilderFieldCategory;
  isCustom: boolean;
  relationshipPathId?: string | undefined;
};

export type ReachableEntity = {
  entityId: string;
  entityDisplayName: string;
  distance: number;
  relationshipPath?: SemanticRelationshipPath | undefined;
  pathLabel: string;
  entity: SemanticEntity;
};

export type ReachableBuilderField = BuilderField & {
  entityDisplayName: string;
  relationshipDisplayName?: string | undefined;
  pathLabel: string;
  isRelated: boolean;
  distance: number;
};

export type BuilderDimension = {
  fieldId: string;
  alias?: string | undefined;
  relationshipPathId?: string | undefined;
};

export type BuilderMeasure = {
  fieldId: string;
  aggregation: MeasureAggregation;
  alias: string;
  relationshipPathId?: string | undefined;
};

export type BuilderTimeDimension = {
  fieldId: string;
  grain: TimeGrain;
  alias?: string | undefined;
  relationshipPathId?: string | undefined;
};

export type BuilderSlotBindings = {
  xAxisFieldId?: string | undefined;
  xAxisType?: "dimension" | "time" | undefined;
  yAxisMeasureIndex?: number | undefined;
  legendFieldId?: string | undefined;
  categoryFieldId?: string | undefined;
  valueMeasureIndex?: number | undefined;
  sliceFieldId?: string | undefined;
};

export type ReportBuilderState = {
  id?: string | undefined;
  title: string;
  primaryEntityId: string;
  chartType: RecommendedChartType;
  dimensions: BuilderDimension[];
  measures: BuilderMeasure[];
  timeDimension: BuilderTimeDimension | null;
  filters: ReportFilter[];
  sorting: ReportSort[];
  limit: number;
  slots: BuilderSlotBindings;
};

export type DateRangePreset =
  | "today"
  | "yesterday"
  | "last_7_days"
  | "last_30_days"
  | "this_week"
  | "last_week"
  | "this_month"
  | "last_month"
  | "this_quarter"
  | "last_quarter"
  | "this_year"
  | "last_year"
  | "custom";

export const SUPPORTED_AGGREGATIONS: MeasureAggregation[] = [
  "count",
  "count_distinct",
  "sum",
  "avg",
  "min",
  "max",
];

export const SUPPORTED_TIME_GRAINS: TimeGrain[] = [
  "day",
  "week",
  "month",
  "quarter",
  "year",
];

export const SUPPORTED_CHART_TYPES: RecommendedChartType[] = [
  "table",
  "bar",
  "column",
  "line",
  "pie",
  "donut",
];

export const STRING_FILTER_OPERATORS: Array<{ op: ReportFilter["operator"]; label: string }> = [
  { op: "equals", label: "Equals" },
  { op: "not_equals", label: "Does not equal" },
  { op: "contains", label: "Contains" },
  { op: "starts_with", label: "Starts with" },
  { op: "in", label: "Is in list" },
  { op: "not_in", label: "Is not in list" },
  { op: "is_null", label: "Is empty" },
  { op: "is_not_null", label: "Is not empty" },
];

export const NUMERIC_FILTER_OPERATORS: Array<{ op: ReportFilter["operator"]; label: string }> = [
  { op: "equals", label: "=" },
  { op: "not_equals", label: "!=" },
  { op: "greater_than", label: ">" },
  { op: "greater_than_or_equal", label: ">=" },
  { op: "less_than", label: "<" },
  { op: "less_than_or_equal", label: "<=" },
  { op: "between", label: "Between" },
  { op: "is_null", label: "Is empty" },
  { op: "is_not_null", label: "Is not empty" },
];

export const DATE_FILTER_OPERATORS: Array<{ op: ReportFilter["operator"]; label: string }> = [
  { op: "equals", label: "On date" },
  { op: "greater_than_or_equal", label: "On or after" },
  { op: "less_than_or_equal", label: "On or before" },
  { op: "between", label: "Between" },
  { op: "is_null", label: "Is empty" },
  { op: "is_not_null", label: "Is not empty" },
];

/**
 * Resolves a relative date range preset into ISO date string boundaries.
 */
export function resolveDateRangePreset(preset: DateRangePreset, refDate?: Date): { fromIso: string; toIso?: string } {
  const now = refDate ? new Date(refDate) : new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth(); // 0-indexed
  const day = now.getUTCDate();

  switch (preset) {
    case "today": {
      const start = new Date(Date.UTC(year, month, day, 0, 0, 0));
      const end = new Date(Date.UTC(year, month, day, 23, 59, 59, 999));
      return { fromIso: start.toISOString(), toIso: end.toISOString() };
    }
    case "yesterday": {
      const start = new Date(Date.UTC(year, month, day - 1, 0, 0, 0));
      const end = new Date(Date.UTC(year, month, day - 1, 23, 59, 59, 999));
      return { fromIso: start.toISOString(), toIso: end.toISOString() };
    }
    case "last_7_days": {
      const start = new Date(Date.UTC(year, month, day - 7, 0, 0, 0));
      return { fromIso: start.toISOString(), toIso: now.toISOString() };
    }
    case "last_30_days": {
      const start = new Date(Date.UTC(year, month, day - 30, 0, 0, 0));
      return { fromIso: start.toISOString(), toIso: now.toISOString() };
    }
    case "this_week": {
      const dayOfWeek = now.getUTCDay(); // 0 is Sunday
      const diffToMonday = (dayOfWeek + 6) % 7;
      const start = new Date(Date.UTC(year, month, day - diffToMonday, 0, 0, 0));
      return { fromIso: start.toISOString(), toIso: now.toISOString() };
    }
    case "last_week": {
      const dayOfWeek = now.getUTCDay();
      const diffToMonday = (dayOfWeek + 6) % 7;
      const start = new Date(Date.UTC(year, month, day - diffToMonday - 7, 0, 0, 0));
      const end = new Date(Date.UTC(year, month, day - diffToMonday - 1, 23, 59, 59, 999));
      return { fromIso: start.toISOString(), toIso: end.toISOString() };
    }
    case "this_month": {
      const start = new Date(Date.UTC(year, month, 1, 0, 0, 0));
      return { fromIso: start.toISOString(), toIso: now.toISOString() };
    }
    case "last_month": {
      const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0));
      const end = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
      return { fromIso: start.toISOString(), toIso: end.toISOString() };
    }
    case "this_quarter": {
      const qMonth = Math.floor(month / 3) * 3;
      const start = new Date(Date.UTC(year, qMonth, 1, 0, 0, 0));
      return { fromIso: start.toISOString(), toIso: now.toISOString() };
    }
    case "last_quarter": {
      const qMonth = Math.floor(month / 3) * 3;
      const start = new Date(Date.UTC(year, qMonth - 3, 1, 0, 0, 0));
      const end = new Date(Date.UTC(year, qMonth, 0, 23, 59, 59, 999));
      return { fromIso: start.toISOString(), toIso: end.toISOString() };
    }
    case "this_year": {
      const start = new Date(Date.UTC(year, 0, 1, 0, 0, 0));
      return { fromIso: start.toISOString(), toIso: now.toISOString() };
    }
    case "last_year": {
      const start = new Date(Date.UTC(year - 1, 0, 1, 0, 0, 0));
      const end = new Date(Date.UTC(year - 1, 11, 31, 23, 59, 59, 999));
      return { fromIso: start.toISOString(), toIso: end.toISOString() };
    }
    default:
      return { fromIso: now.toISOString() };
  }
}

/**
 * Categorizes a field into Dimension, Measure, or Time based on data type and semantic type.
 */
export function categorizeField(field: {
  dataType: string;
  semanticType?: SemanticType | undefined;
}): BuilderFieldCategory {
  const dt = (field.dataType || "").toLowerCase();
  const st = field.semanticType;

  if (
    st === "datetime" ||
    st === "date" ||
    dt.includes("timestamp") ||
    dt.includes("date") ||
    dt.includes("time")
  ) {
    return "time";
  }

  if (
    st === "number" ||
    st === "currency" ||
    dt.includes("int") ||
    dt.includes("numeric") ||
    dt.includes("decimal") ||
    dt.includes("float") ||
    dt.includes("double") ||
    dt.includes("money") ||
    dt.includes("real")
  ) {
    return "measure";
  }

  return "dimension";
}

/**
 * Returns available aggregation methods for a given field category and semantic type.
 */
export function getAvailableAggregations(
  category: BuilderFieldCategory,
  semanticType?: SemanticType | undefined
): MeasureAggregation[] {
  if (category === "measure") {
    return ["sum", "avg", "min", "max", "count", "count_distinct"];
  }
  // Dimensions and Time fields only support count and count distinct
  return ["count", "count_distinct"];
}

/**
 * Initializes a clean, empty builder state for a primary entity.
 */
export function createDefaultBuilderState(
  primaryEntityId: string,
  entityDisplayName?: string
): ReportBuilderState {
  let title = "Custom Report";
  if (entityDisplayName && entityDisplayName.trim()) {
    title = `${entityDisplayName.trim()} Report`;
  } else if (primaryEntityId && primaryEntityId.trim()) {
    title = `${primaryEntityId.trim()} Report`;
  }

  return {
    title,
    primaryEntityId,
    chartType: "column",
    dimensions: [],
    measures: [],
    timeDimension: null,
    filters: [],
    sorting: [],
    limit: 100,
    slots: {},
  };
}

export type ValidationResult = {
  valid: boolean;
  errors: string[];
};

/**
 * Validates the builder state before compilation or execution.
 */
export function validateBuilderState(state: ReportBuilderState): ValidationResult {
  const errors: string[] = [];

  if (!state.primaryEntityId || !state.primaryEntityId.trim()) {
    errors.push("Primary entity must be selected.");
  }

  if (!state.title || !state.title.trim()) {
    errors.push("Report title cannot be empty.");
  }

  if (!SUPPORTED_CHART_TYPES.includes(state.chartType)) {
    errors.push(`Unsupported chart type: ${state.chartType}`);
  }

  // Validate measure aggregations
  for (const m of state.measures) {
    if (!m.fieldId) {
      errors.push("Measure must have a valid fieldId.");
    }
    if (!SUPPORTED_AGGREGATIONS.includes(m.aggregation)) {
      errors.push(`Invalid aggregation '${m.aggregation}' for measure '${m.fieldId}'.`);
    }
  }

  // Validate time grain if time dimension is present
  if (state.timeDimension) {
    if (!state.timeDimension.fieldId) {
      errors.push("Time dimension must have a valid fieldId.");
    }
    if (!SUPPORTED_TIME_GRAINS.includes(state.timeDimension.grain)) {
      errors.push(`Invalid time grain '${state.timeDimension.grain}'.`);
    }
  }

  const hasDimension = state.dimensions.length > 0 || state.timeDimension !== null;
  const hasMeasure = state.measures.length > 0;

  switch (state.chartType) {
    case "table":
      if (!hasDimension && !hasMeasure) {
        errors.push("Table requires at least one dimension or measure.");
      }
      break;

    case "bar":
    case "column":
      if (!hasDimension) {
        errors.push(`${state.chartType === "bar" ? "Bar" : "Column"} chart requires at least one category dimension.`);
      }
      if (!hasMeasure) {
        errors.push(`${state.chartType === "bar" ? "Bar" : "Column"} chart requires at least one measure.`);
      }
      break;

    case "line":
      if (!hasDimension) {
        errors.push("Line chart requires a dimension or time axis.");
      }
      if (!hasMeasure) {
        errors.push("Line chart requires at least one measure.");
      }
      break;

    case "pie":
    case "donut":
      if (state.dimensions.length === 0 && !state.timeDimension) {
        errors.push(`${state.chartType === "pie" ? "Pie" : "Donut"} chart requires a slice dimension.`);
      }
      if (state.measures.length === 0) {
        errors.push(`${state.chartType === "pie" ? "Pie" : "Donut"} chart requires a value measure.`);
      }
      break;
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Compiles a ReportBuilderState into the canonical ReportSpec.
 */
export function buildReportSpecFromState(state: ReportBuilderState): ReportSpec {
  const validation = validateBuilderState(state);
  if (!validation.valid) {
    throw new Error(`Invalid report builder configuration: ${validation.errors.join("; ")}`);
  }

  const specMeasures: ReportSpecMeasure[] = state.measures.map((m) => ({
    fieldId: m.fieldId,
    aggregation: m.aggregation,
    alias: m.alias || `${m.aggregation}_${m.fieldId.split(".").pop()}`,
    relationshipPathId: m.relationshipPathId,
  }));

  const specDimensions: ReportSpecDimension[] = state.dimensions.map((d) => ({
    fieldId: d.fieldId,
    alias: d.alias,
    relationshipPathId: d.relationshipPathId,
  }));

  const specTimeDimension: ReportSpecTimeDimension | undefined = state.timeDimension
    ? {
        fieldId: state.timeDimension.fieldId,
        grain: state.timeDimension.grain,
        alias: state.timeDimension.alias,
        relationshipPathId: state.timeDimension.relationshipPathId,
      }
    : undefined;

  const specSorting: ReportSpecSort[] = state.sorting.map((s) => ({
    fieldId: s.fieldId,
    direction: s.direction,
  }));

  return {
    id: state.id || `report_spec_${Date.now()}`,
    title: state.title.trim(),
    description: `Report on ${state.primaryEntityId} configured as ${state.chartType}.`,
    primaryEntityId: state.primaryEntityId,
    dimensions: specDimensions.length > 0 ? specDimensions : undefined,
    measures: specMeasures,
    timeDimension: specTimeDimension,
    filters: state.filters && state.filters.length > 0 ? state.filters : undefined,
    sorting: specSorting.length > 0 ? specSorting : undefined,
    limit: Math.min(Math.max(1, state.limit || 100), 5000),
    chartType: state.chartType,
  };
}

/**
 * Populates a ReportBuilderState from a canonical ReportSpec (e.g. from AI Analyst or Saved Report).
 */
export function populateBuilderStateFromSpec(spec: ReportSpec): ReportBuilderState {
  const dimensions: BuilderDimension[] = (spec.dimensions || []).map((d) => ({
    fieldId: d.fieldId,
    alias: d.alias,
    relationshipPathId: d.relationshipPathId,
  }));

  const measures: BuilderMeasure[] = (spec.measures || []).map((m) => ({
    fieldId: m.fieldId,
    aggregation: m.aggregation,
    alias: m.alias || `${m.aggregation}_${m.fieldId.split(".").pop()}`,
    relationshipPathId: m.relationshipPathId,
  }));

  const timeDimension: BuilderTimeDimension | null = spec.timeDimension
    ? {
        fieldId: spec.timeDimension.fieldId,
        grain: spec.timeDimension.grain,
        alias: spec.timeDimension.alias,
        relationshipPathId: spec.timeDimension.relationshipPathId,
      }
    : null;

  const filters: ReportFilter[] = (spec.filters || []).map((f) => ({
    fieldId: f.fieldId,
    relationshipPathId: f.relationshipPathId,
    operator: f.operator,
    values: f.values,
  }));

  const sorting: ReportSort[] = (spec.sorting || []).map((s) => ({
    fieldId: s.fieldId || "",
    direction: s.direction,
  }));

  return {
    id: spec.id,
    title: spec.title || "Custom Report",
    primaryEntityId: spec.primaryEntityId,
    chartType: spec.chartType || "column",
    dimensions,
    measures,
    timeDimension,
    filters,
    sorting,
    limit: spec.limit || 100,
    slots: {
      xAxisFieldId: dimensions[0]?.fieldId || timeDimension?.fieldId,
      xAxisType: timeDimension ? "time" : "dimension",
      yAxisMeasureIndex: measures.length > 0 ? 0 : undefined,
    },
  };
}

/**
 * Traverses the SemanticCatalog relationship graph starting from rootEntityId up to maxDistance hops.
 * Discovers all reachable entities and builds deterministic, composed SemanticRelationshipPath objects.
 */
export function getReachableEntities(
  catalog: SemanticCatalog,
  rootEntityId: string,
  maxDistance = 4
): ReachableEntity[] {
  if (!catalog || !Array.isArray(catalog.entities) || !rootEntityId) {
    return [];
  }

  const entityMap = new Map<string, SemanticEntity>();
  for (const entity of catalog.entities) {
    entityMap.set(entity.id, entity);
  }

  const rootEntity = entityMap.get(rootEntityId);
  if (!rootEntity) return [];

  const results: ReachableEntity[] = [
    {
      entityId: rootEntity.id,
      entityDisplayName: rootEntity.displayName || rootEntity.id,
      distance: 0,
      relationshipPath: undefined,
      pathLabel: rootEntity.displayName || rootEntity.id,
      entity: rootEntity,
    },
  ];

  type QueueItem = {
    entity: SemanticEntity;
    distance: number;
    path: SemanticRelationshipPath[];
    visitedEntities: Set<string>;
  };

  const queue: QueueItem[] = [
    {
      entity: rootEntity,
      distance: 0,
      path: [],
      visitedEntities: new Set([rootEntity.id]),
    },
  ];

  const bestDistanceMap = new Map<string, number>();
  bestDistanceMap.set(rootEntity.id, 0);

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || current.distance >= maxDistance) continue;

    for (const rel of current.entity.relationships || []) {
      const targetEntity = entityMap.get(rel.toEntityId);
      if (!targetEntity) continue;

      if (current.visitedEntities.has(targetEntity.id)) continue;

      const newDistance = current.distance + 1;
      const nextVisited = new Set(current.visitedEntities);
      nextVisited.add(targetEntity.id);

      const nextPath = [...current.path, rel];

      let composedPath: SemanticRelationshipPath;
      let pathLabel: string;

      if (nextPath.length === 1) {
        composedPath = rel;
        pathLabel = `${rootEntity.displayName || rootEntity.id} → ${targetEntity.displayName || targetEntity.id}`;
      } else {
        const allSteps: SemanticRelationshipStep[] = [];
        for (const p of nextPath) {
          allSteps.push(...p.steps);
        }

        const pathId = nextPath.map((p) => p.id).join("->");
        const intermediateLabels = nextPath.slice(0, -1).map((p) => {
          const intermediate = entityMap.get(p.toEntityId);
          return intermediate ? (intermediate.displayName || intermediate.id) : p.toEntityId;
        });

        composedPath = {
          id: pathId,
          fromEntityId: rootEntity.id,
          toEntityId: targetEntity.id,
          displayName: `${targetEntity.displayName || targetEntity.id} (via ${intermediateLabels.join(" → ")})`,
          joinType: "left",
          cardinality: rel.cardinality,
          confidence: "verified",
          steps: allSteps,
        };

        const fullBreadcrumb = [
          rootEntity.displayName || rootEntity.id,
          ...intermediateLabels,
          targetEntity.displayName || targetEntity.id,
        ];
        pathLabel = fullBreadcrumb.join(" → ");
      }

      const currentBest = bestDistanceMap.get(targetEntity.id);
      if (currentBest === undefined || newDistance < currentBest) {
        bestDistanceMap.set(targetEntity.id, newDistance);
        results.push({
          entityId: targetEntity.id,
          entityDisplayName: targetEntity.displayName || targetEntity.id,
          distance: newDistance,
          relationshipPath: composedPath,
          pathLabel,
          entity: targetEntity,
        });
      }

      queue.push({
        entity: targetEntity,
        distance: newDistance,
        path: nextPath,
        visitedEntities: nextVisited,
      });
    }
  }

  return results;
}

/**
 * Returns all selectable fields across the root entity and all reachable related entities.
 */
export function getReachableFields(
  catalog: SemanticCatalog,
  rootEntityId: string,
  maxDistance = 4
): ReachableBuilderField[] {
  const reachableEntities = getReachableEntities(catalog, rootEntityId, maxDistance);
  const fields: ReachableBuilderField[] = [];

  for (const reachable of reachableEntities) {
    const isRoot = reachable.distance === 0;
    for (const f of reachable.entity.fields || []) {
      const category = categorizeField(f);
      fields.push({
        fieldId: f.id,
        displayName: f.displayName || f.name,
        entityId: reachable.entityId,
        entityName: reachable.entity.physicalSource?.table || reachable.entityId,
        entityDisplayName: reachable.entityDisplayName,
        dataType: f.dataType,
        semanticType: f.semanticType,
        category,
        isCustom: Boolean(f.isCustom),
        relationshipPathId: reachable.relationshipPath?.id,
        relationshipDisplayName: reachable.relationshipPath?.displayName,
        pathLabel: reachable.pathLabel,
        isRelated: !isRoot,
        distance: reachable.distance,
      });
    }
  }

  return fields;
}

/**
 * Resolves a relationship path from rootEntityId to a target entity or path ID.
 */
export function resolveRelationshipPath(
  catalog: SemanticCatalog,
  rootEntityId: string,
  targetEntityIdOrPathId: string
): SemanticRelationshipPath | undefined {
  if (!catalog || !rootEntityId || !targetEntityIdOrPathId) return undefined;

  const reachable = getReachableEntities(catalog, rootEntityId, 4);
  // Match by exact relationshipPath.id first
  const byPathId = reachable.find(
    (r) => r.relationshipPath && r.relationshipPath.id === targetEntityIdOrPathId
  );
  if (byPathId && byPathId.relationshipPath) {
    return byPathId.relationshipPath;
  }
  // Match by target entityId
  const byEntityId = reachable.find(
    (r) => r.distance > 0 && r.entityId === targetEntityIdOrPathId && r.relationshipPath
  );
  return byEntityId?.relationshipPath;
}
