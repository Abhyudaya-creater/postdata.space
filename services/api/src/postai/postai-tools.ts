import { randomUUID } from "node:crypto";
import type {
  PostAIArtifact,
  PostAIToolDefinition,
  PostAIToolResult,
  ReportArtifactData,
  SchemaArtifactData,
  SemanticModelArtifactData,
} from "../../../../packages/shared/src/postai.js";
import type { ReportSpec, RecommendedChartType, MeasureAggregation, TimeGrain } from "../../../../packages/shared/src/ai.js";
import type { ReportFilter, ReportFilterOperator } from "../../../../packages/shared/src/reporting.js";
import type { PostAITool, PostAIExecutionContext } from "./postai-types.js";
import { discoverCatalog } from "../discovery/discovery-service.js";
import { discoverSemanticCatalog } from "../semantic/semantic-service.js";
import { ReportSpecCompiler } from "../ai/reportspec-compiler.js";
import { executeReportPreview, executeReport } from "../reporting/report-execution-service.js";

export function extractReportSpec(input: Record<string, unknown>): ReportSpec | undefined {
  if (!input || typeof input !== "object") return undefined;
  if (input.reportSpec && typeof input.reportSpec === "object") {
    return input.reportSpec as ReportSpec;
  }
  if (input.report_spec && typeof input.report_spec === "object") {
    return input.report_spec as ReportSpec;
  }
  if (input.spec && typeof input.spec === "object") {
    return input.spec as ReportSpec;
  }
  if (input.data && typeof input.data === "object") {
    const dataObj = input.data as Record<string, unknown>;
    if (dataObj.reportSpec && typeof dataObj.reportSpec === "object") {
      return dataObj.reportSpec as ReportSpec;
    }
  }
  if (
    typeof input.primaryEntityId === "string" &&
    (Array.isArray(input.measures) || input.timeDimension || Array.isArray(input.dimensions))
  ) {
    return input as unknown as ReportSpec;
  }
  return undefined;
}

/**
 * Tool 1: discover_schema
 * Discovers the physical PostgreSQL tables and columns without exposing secrets.
 */
export class DiscoverSchemaTool implements PostAITool {
  constructor(
    private readonly discoverCatalogFn: typeof discoverCatalog = discoverCatalog,
  ) {}

  readonly definition: PostAIToolDefinition = {
    name: "discover_schema",
    description: "Inspects the physical database schema (tables, columns, foreign keys) for the connected PostgreSQL database.",
    category: "discovery",
    parameters: {
      type: "object",
      properties: {
        forceRefresh: { type: "boolean", description: "Whether to bypass cached schema" },
      },
    },
    requiresApproval: false,
  };

  async execute(context: PostAIExecutionContext, input: Record<string, unknown>): Promise<PostAIToolResult> {
    const result = await this.discoverCatalogFn(
      context.connectionId,
      context.ownerSubject,
      context.mStore,
      context.sStore,
    );

    if (!result.ok) {
      return {
        ok: false,
        error: result.error,
        message: result.message,
      };
    }

    const allTables = result.catalog.schemas.flatMap((s) => s.tables);
    const tableCount = allTables.length;
    const columnCount = allTables.reduce((acc: number, t) => acc + t.fields.length, 0);

    const artifact: PostAIArtifact<SchemaArtifactData> = {
      id: `art_schema_${randomUUID().slice(0, 8)}`,
      conversationId: context.conversationId,
      type: "SCHEMA",
      title: `Physical Schema: ${result.catalog.database}`,
      summary: `Discovered ${tableCount} table(s) and ${columnCount} total column(s).`,
      data: {
        database: result.catalog.database,
        schema: result.catalog,
        tableCount,
        columnCount,
      },
      createdAt: new Date().toISOString(),
    };

    return {
      ok: true,
      data: {
        database: result.catalog.database,
        tableCount,
        columnCount,
        tables: allTables.map((t) => ({ name: t.name, columnCount: t.fields.length })),
      },
      artifacts: [artifact],
    };
  }
}

/**
 * Tool 2: get_semantic_catalog
 * Resolves verified semantic business entities, dimensions, measures, and relationships.
 */
export class GetSemanticCatalogTool implements PostAITool {
  constructor(
    private readonly catalogResolver: typeof discoverSemanticCatalog = discoverSemanticCatalog,
  ) {}

  readonly definition: PostAIToolDefinition = {
    name: "get_semantic_catalog",
    description: "Retrieves the governed semantic catalog for business-level entity and metric discovery.",
    category: "semantic",
    parameters: {
      type: "object",
      properties: {
        entityId: { type: "string", description: "Optional specific entity ID to filter" },
      },
    },
    requiresApproval: false,
  };

  async execute(context: PostAIExecutionContext, input: Record<string, unknown>): Promise<PostAIToolResult> {
    const result = await this.catalogResolver(
      context.connectionId,
      context.ownerSubject,
      context.mStore,
      context.sStore,
    );

    if (!result.ok) {
      return {
        ok: false,
        error: result.error,
        message: result.message,
      };
    }

    const catalog = result.catalog;
    const entityCount = catalog.entities.length;
    const relationshipCount = catalog.entities.reduce((acc: number, e) => acc + e.relationships.length, 0);

    const artifact: PostAIArtifact<SemanticModelArtifactData> = {
      id: `art_semantic_${randomUUID().slice(0, 8)}`,
      conversationId: context.conversationId,
      type: "SEMANTIC_MODEL",
      title: `Semantic Model: ${catalog.database}`,
      summary: `Semantic model contains ${entityCount} entities and ${relationshipCount} verified relationship paths.`,
      data: {
        database: catalog.database,
        catalog,
        entityCount,
        relationshipCount,
      },
      createdAt: new Date().toISOString(),
    };

    return {
      ok: true,
      data: {
        database: catalog.database,
        entityCount,
        relationshipCount,
        entities: catalog.entities.map((e) => ({
          id: e.id,
          displayName: e.displayName,
          fieldCount: e.fields.length,
          relationships: e.relationships.map((r) => ({ id: r.id, toEntityId: r.toEntityId })),
        })),
      },
      artifacts: [artifact],
    };
  }
}

/**
 * Tool 3: get_relationships
 * Inspects verified cross-entity join paths from the governed SemanticCatalog.
 */
export class GetRelationshipsTool implements PostAITool {
  constructor(
    private readonly catalogResolver: typeof discoverSemanticCatalog = discoverSemanticCatalog,
  ) {}

  readonly definition: PostAIToolDefinition = {
    name: "get_relationships",
    description: "Returns verified join paths and cardinality between entities in the semantic graph.",
    category: "semantic",
    parameters: {
      type: "object",
      properties: {
        entityId: { type: "string", description: "Source entity ID (e.g. 'lead', 'deal', 'company')" },
      },
      required: ["entityId"],
    },
    requiresApproval: false,
  };

  async execute(context: PostAIExecutionContext, input: Record<string, unknown>): Promise<PostAIToolResult> {
    const entityId = String(input.entityId || "").trim();
    if (!entityId) {
      return {
        ok: false,
        error: "INVALID_ARGUMENT",
        message: "entityId is required to inspect relationships.",
      };
    }

    const result = await this.catalogResolver(
      context.connectionId,
      context.ownerSubject,
      context.mStore,
      context.sStore,
    );

    if (!result.ok) {
      return {
        ok: false,
        error: result.error,
        message: result.message,
      };
    }

    const entity = result.catalog.entities.find((e) => e.id.toLowerCase() === entityId.toLowerCase());
    if (!entity) {
      return {
        ok: false,
        error: "ENTITY_NOT_FOUND",
        message: `Entity '${entityId}' not found in semantic catalog.`,
      };
    }

    return {
      ok: true,
      data: {
        entityId: entity.id,
        relationships: entity.relationships.map((r) => ({
          id: r.id,
          toEntityId: r.toEntityId,
          cardinality: r.cardinality,
          joinType: r.joinType,
        })),
      },
    };
  }
}

/**
 * Tool 4: build_report_spec
 * Declaratively constructs a canonical ReportSpec without raw SQL.
 */
export class BuildReportSpecTool implements PostAITool {
  readonly definition: PostAIToolDefinition = {
    name: "build_report_spec",
    description: "Constructs a canonical ReportSpec definition from entity, dimensions, measures, time dimension, filters, sorting, and chart type.",
    category: "reporting",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Descriptive title for the report" },
        primaryEntityId: { type: "string", description: "Root business entity ID (e.g. 'lead', 'deal', 'contact')" },
        dimensions: {
          type: "array",
          description: "Categorical group-by dimensions",
          items: {
            type: "object",
            properties: {
              fieldId: { type: "string", description: "Fully qualified or base field ID (e.g. 'lead.source' or 'source')" },
              alias: { type: "string", description: "Optional display label alias" },
              relationshipPathId: { type: "string", description: "Optional relationship path ID for joined fields" },
            },
            required: ["fieldId"],
          },
        },
        measures: {
          type: "array",
          description: "Aggregated metrics",
          items: {
            type: "object",
            properties: {
              fieldId: { type: "string", description: "Field ID to aggregate (e.g. 'lead.id', 'deal.amount')" },
              aggregation: { type: "string", enum: ["count", "count_distinct", "sum", "avg", "min", "max"] },
              alias: { type: "string", description: "Display label alias (e.g. 'Total Leads', 'Total Deal Value')" },
              relationshipPathId: { type: "string", description: "Optional relationship path ID for joined fields" },
            },
            required: ["fieldId", "aggregation"],
          },
        },
        timeDimension: {
          type: "object",
          description: "Optional time-series grouping dimension",
          properties: {
            fieldId: { type: "string", description: "Timestamp or date field ID (e.g. 'lead.created_at')" },
            grain: { type: "string", enum: ["day", "week", "month", "quarter", "year"] },
            alias: { type: "string", description: "Optional display label alias" },
            relationshipPathId: { type: "string", description: "Optional relationship path ID" },
          },
          required: ["fieldId", "grain"],
        },
        filters: {
          type: "array",
          description: "Declarative filter criteria",
          items: {
            type: "object",
            properties: {
              fieldId: { type: "string" },
              operator: { type: "string", enum: ["equals", "not_equals", "greater_than", "greater_than_or_equal", "less_than", "less_than_or_equal", "in", "not_in", "contains", "not_contains", "is_null", "is_not_null", "between"] },
              value: {},
              relationshipPathId: { type: "string" },
            },
            required: ["fieldId", "operator"],
          },
        },
        sorting: {
          type: "array",
          description: "Order by specifications",
          items: {
            type: "object",
            properties: {
              fieldId: { type: "string" },
              direction: { type: "string", enum: ["asc", "desc"] },
            },
            required: ["fieldId", "direction"],
          },
        },
        limit: { type: "number", description: "Max rows to return (default: 100, max: 10000)" },
        chartType: { type: "string", enum: ["table", "column", "bar", "line", "pie", "donut"], description: "Preferred visualization type" },
      },
      required: ["title", "primaryEntityId", "measures"],
    },
    requiresApproval: false,
  };

  async execute(context: PostAIExecutionContext, input: Record<string, unknown>): Promise<PostAIToolResult> {
    const title = String(input.title || "Report").trim();
    const primaryEntityId = String(input.primaryEntityId || "").trim();
    if (!primaryEntityId) {
      return {
        ok: false,
        error: "INVALID_ARGUMENT",
        message: "primaryEntityId is required to build a ReportSpec.",
      };
    }

    const measuresRaw = (input.measures as Array<Record<string, unknown>>) || [];
    if (!Array.isArray(measuresRaw) || measuresRaw.length === 0) {
      return {
        ok: false,
        error: "INVALID_ARGUMENT",
        message: "At least one measure is required in ReportSpec.",
      };
    }

    let defaultChartType: RecommendedChartType = "table";
    if (input.timeDimension && typeof input.timeDimension === "object") {
      defaultChartType = "line";
    } else if (Array.isArray(input.dimensions) && input.dimensions.length > 0) {
      defaultChartType = "column";
    }

    const spec: ReportSpec = {
      id: `spec_${randomUUID().slice(0, 8)}`,
      title,
      description: String(input.description || `Report on ${primaryEntityId}`),
      primaryEntityId,
      measures: measuresRaw.map((m) => {
        const fieldId = String(m.fieldId);
        const agg = (m.aggregation as MeasureAggregation) || "count";
        const alias = m.alias ? String(m.alias) : `${agg.toUpperCase()} of ${fieldId.split(".").pop()}`;
        return {
          fieldId,
          aggregation: agg,
          alias,
          ...(m.relationshipPathId ? { relationshipPathId: String(m.relationshipPathId) } : {}),
        };
      }),
      chartType: (input.chartType as RecommendedChartType) || defaultChartType,
    };

    if (Array.isArray(input.dimensions) && input.dimensions.length > 0) {
      spec.dimensions = (input.dimensions as Array<Record<string, unknown>>).map((d) => ({
        fieldId: String(d.fieldId),
        ...(d.alias ? { alias: String(d.alias) } : {}),
        ...(d.relationshipPathId ? { relationshipPathId: String(d.relationshipPathId) } : {}),
      }));
    }

    if (input.timeDimension && typeof input.timeDimension === "object") {
      const td = input.timeDimension as Record<string, unknown>;
      spec.timeDimension = {
        fieldId: String(td.fieldId),
        grain: (td.grain as TimeGrain) || "month",
        ...(td.alias ? { alias: String(td.alias) } : {}),
        ...(td.relationshipPathId ? { relationshipPathId: String(td.relationshipPathId) } : {}),
      };
    }

    if (Array.isArray(input.filters) && input.filters.length > 0) {
      spec.filters = (input.filters as Array<Record<string, unknown>>).map((f) => {
        let values: unknown[] = [];
        if (Array.isArray(f.values)) {
          values = f.values;
        } else if (f.value !== undefined) {
          values = [f.value];
        } else if (f.val !== undefined) {
          values = [f.val];
        }
        return {
          fieldId: String(f.fieldId),
          operator: (f.operator as ReportFilterOperator) || "equals",
          values: values as Array<string | number | boolean | null>,
          ...(f.relationshipPathId ? { relationshipPathId: String(f.relationshipPathId) } : {}),
        };
      });
    }

    if (Array.isArray(input.sorting) && input.sorting.length > 0) {
      spec.sorting = (input.sorting as Array<Record<string, unknown>>).map((s) => ({
        direction: s.direction === "desc" ? "desc" : "asc",
        ...(s.fieldId ? { fieldId: String(s.fieldId) } : {}),
        ...(s.alias ? { alias: String(s.alias) } : {}),
      }));
    }

    if (typeof input.limit === "number") {
      spec.limit = Math.max(1, Math.min(input.limit, 10_000));
    }

    return {
      ok: true,
      data: { reportSpec: spec },
    };
  }
}

/**
 * Tool 5: validate_report_spec
 * Validates a ReportSpec against the SemanticCatalog using ReportSpecCompiler.
 */
export class ValidateReportSpecTool implements PostAITool {
  constructor(
    private readonly catalogResolver: typeof discoverSemanticCatalog = discoverSemanticCatalog,
  ) {}

  readonly definition: PostAIToolDefinition = {
    name: "validate_report_spec",
    description: "Validates a ReportSpec against the live SemanticCatalog to guarantee compile and join correctness.",
    category: "reporting",
    parameters: {
      type: "object",
      properties: {
        reportSpec: { type: "object", description: "The ReportSpec to validate" },
      },
      required: ["reportSpec"],
    },
    requiresApproval: false,
  };

  async execute(context: PostAIExecutionContext, input: Record<string, unknown>): Promise<PostAIToolResult> {
    const spec = extractReportSpec(input);
    if (!spec || typeof spec !== "object") {
      return {
        ok: false,
        error: "INVALID_ARGUMENT",
        message: "reportSpec object is required.",
      };
    }

    const catResult = await this.catalogResolver(
      context.connectionId,
      context.ownerSubject,
      context.mStore,
      context.sStore,
    );

    if (!catResult.ok) {
      return {
        ok: false,
        error: catResult.error,
        message: catResult.message,
      };
    }

    const compilation = ReportSpecCompiler.compile(spec, catResult.catalog);
    if (!compilation.valid) {
      return {
        ok: false,
        error: "VALIDATION_FAILED",
        message: "ReportSpec failed semantic compilation: " + compilation.errors.map((e) => e.message).join("; "),
        data: { valid: false, errors: compilation.errors, warnings: [] },
      };
    }

    return {
      ok: true,
      data: {
        valid: true,
        errors: [],
        warnings: [],
        resolved: {
          rootEntityId: compilation.resolved.rootEntity.id,
          selectCount: compilation.resolved.selectedFields.length,
          groupByCount: compilation.resolved.groupBy?.length || 0,
          filterCount: compilation.resolved.filters?.length || 0,
        },
      },
    };
  }
}

/**
 * Tool 6: preview_report
 * Runs a governed read-only preview execution and returns a REPORT artifact.
 */
export class PreviewReportTool implements PostAITool {
  constructor(
    private readonly previewExecutor: typeof executeReportPreview = executeReportPreview,
  ) {}

  readonly definition: PostAIToolDefinition = {
    name: "preview_report",
    description: "Executes a governed read-only PostgreSQL preview for a ReportSpec and generates a REPORT artifact.",
    category: "reporting",
    parameters: {
      type: "object",
      properties: {
        reportSpec: { type: "object", description: "The ReportSpec to preview" },
        timeoutMs: { type: "number", description: "Optional execution timeout in milliseconds" },
      },
      required: ["reportSpec"],
    },
    requiresApproval: false,
  };

  async execute(context: PostAIExecutionContext, input: Record<string, unknown>): Promise<PostAIToolResult> {
    const spec = extractReportSpec(input);
    if (!spec || typeof spec !== "object") {
      return {
        ok: false,
        error: "INVALID_ARGUMENT",
        message: "reportSpec is required for preview.",
      };
    }

    const timeoutMs = typeof input.timeoutMs === "number" ? input.timeoutMs : context.options?.timeoutMs;

    const previewRes = await this.previewExecutor(
      context.connectionId,
      context.ownerSubject,
      spec,
      context.mStore,
      context.sStore,
      timeoutMs,
    );

    if (!previewRes.ok) {
      return {
        ok: false,
        error: previewRes.error,
        message: previewRes.message,
      };
    }

    const artifact: PostAIArtifact<ReportArtifactData> = {
      id: `art_report_${randomUUID().slice(0, 8)}`,
      conversationId: context.conversationId,
      type: "REPORT",
      title: `Report: ${spec.title}`,
      summary: `Generated ${(spec.chartType || "column").toUpperCase()} report preview with ${previewRes.result.totalRowsReturned} row(s) in ${previewRes.result.executionTimeMs}ms.`,
      data: {
        reportSpec: spec,
        previewResult: previewRes.result,
        renderedSql: previewRes.result.queryPlanSummary?.renderedSql,
      },
      createdAt: new Date().toISOString(),
    };

    return {
      ok: true,
      data: {
        preview: previewRes.result,
        reportSpec: spec,
      },
      artifacts: [artifact],
    };
  }
}

/**
 * Tool 7: execute_report
 * Executes full read-only query for destination consumption. Requires approval for large runs.
 */
export class ExecuteReportTool implements PostAITool {
  constructor(
    private readonly reportExecutor: typeof executeReport = executeReport,
  ) {}

  readonly definition: PostAIToolDefinition = {
    name: "execute_report",
    description: "Executes full read-only query against PostgreSQL for spreadsheet writing.",
    category: "reporting",
    parameters: {
      type: "object",
      properties: {
        reportSpec: { type: "object" },
        timeoutMs: { type: "number" },
      },
      required: ["reportSpec"],
    },
    requiresApproval: false,
  };

  async execute(context: PostAIExecutionContext, input: Record<string, unknown>): Promise<PostAIToolResult> {
    const spec = extractReportSpec(input);
    if (!spec || typeof spec !== "object") {
      return {
        ok: false,
        error: "INVALID_ARGUMENT",
        message: "reportSpec is required for execute_report.",
      };
    }

    const timeoutMs = typeof input.timeoutMs === "number" ? input.timeoutMs : context.options?.timeoutMs;

    const execRes = await this.reportExecutor(
      context.connectionId,
      context.ownerSubject,
      spec,
      context.mStore,
      context.sStore,
      timeoutMs,
    );

    if (!execRes.ok) {
      return {
        ok: false,
        error: execRes.error,
        message: execRes.message,
      };
    }

    const artifact: PostAIArtifact<ReportArtifactData> = {
      id: `art_report_exec_${randomUUID().slice(0, 8)}`,
      conversationId: context.conversationId,
      type: "REPORT",
      title: `Executed Report: ${spec.title}`,
      summary: `Returned ${execRes.result.totalRowsReturned} row(s) in ${execRes.result.executionTimeMs}ms.`,
      data: {
        reportSpec: spec,
        executionResult: execRes.result,
      },
      createdAt: new Date().toISOString(),
    };

    return {
      ok: true,
      data: {
        result: execRes.result,
      },
      artifacts: [artifact],
    };
  }
}

/**
 * Tool 8: create_report_sheet
 * Prepares instructions and sheet payload for Google Sheets Add-on.
 */
export class CreateReportSheetTool implements PostAITool {
  readonly definition: PostAIToolDefinition = {
    name: "create_report_sheet",
    description: "Prepares a structured Google Sheets destination creation payload including native chart configuration.",
    category: "sheets",
    parameters: {
      type: "object",
      properties: {
        reportSpec: { type: "object" },
        sheetName: { type: "string" },
      },
      required: ["reportSpec"],
    },
    requiresApproval: true,
  };

  async execute(context: PostAIExecutionContext, input: Record<string, unknown>): Promise<PostAIToolResult> {
    const spec = extractReportSpec(input);
    if (!spec || typeof spec !== "object") {
      return {
        ok: false,
        error: "INVALID_ARGUMENT",
        message: "reportSpec is required for create_report_sheet.",
      };
    }

    const targetSheetName = String(input.sheetName || `Report - ${spec.title}`).trim();

    return {
      ok: true,
      data: {
        action: "CREATE_SHEET_WITH_REPORT",
        sheetName: targetSheetName,
        chartType: spec.chartType,
        title: spec.title,
        reportSpec: spec,
      },
      message: `Prepared sheet creation descriptor for '${targetSheetName}' with chart '${spec.chartType}'.`,
    };
  }
}

/**
 * PostAI Tool Registry
 */
export class PostAIToolRegistry {
  private tools = new Map<string, PostAITool>();

  constructor() {
    this.register(new DiscoverSchemaTool());
    this.register(new GetSemanticCatalogTool());
    this.register(new GetRelationshipsTool());
    this.register(new BuildReportSpecTool());
    this.register(new ValidateReportSpecTool());
    this.register(new PreviewReportTool());
    this.register(new ExecuteReportTool());
    this.register(new CreateReportSheetTool());
  }

  register(tool: PostAITool): void {
    this.tools.set(tool.definition.name, tool);
  }

  getTool(name: string): PostAITool | undefined {
    return this.tools.get(name);
  }

  listTools(): PostAIToolDefinition[] {
    return Array.from(this.tools.values()).map((t) => t.definition);
  }

  async executeTool(
    name: string,
    context: PostAIExecutionContext,
    input: Record<string, unknown>,
  ): Promise<PostAIToolResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      return {
        ok: false,
        error: "TOOL_NOT_FOUND",
        message: `Tool '${name}' is not registered in PostAI tool registry.`,
      };
    }

    try {
      return await tool.execute(context, input);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Tool execution failed unexpectedly.";
      return {
        ok: false,
        error: "TOOL_EXECUTION_ERROR",
        message,
      };
    }
  }
}
