import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  categorizeField,
  getAvailableAggregations,
  createDefaultBuilderState,
  validateBuilderState,
  buildReportSpecFromState,
  type ReportBuilderState,
} from "../packages/shared/src/report-builder.js";

describe("Phase E: Report Builder UI Logic & Validation", () => {
  test("categorizeField accurately categorizes time, measure, and dimension fields", () => {
    // Time
    assert.equal(categorizeField({ dataType: "timestamp", semanticType: "datetime" }), "time");
    assert.equal(categorizeField({ dataType: "timestamptz", semanticType: "datetime" }), "time");
    assert.equal(categorizeField({ dataType: "date", semanticType: "date" }), "time");

    // Measures
    assert.equal(categorizeField({ dataType: "integer", semanticType: "number" }), "measure");
    assert.equal(categorizeField({ dataType: "numeric", semanticType: "currency" }), "measure");
    assert.equal(categorizeField({ dataType: "double precision", semanticType: "number" }), "measure");

    // Dimensions
    assert.equal(categorizeField({ dataType: "varchar", semanticType: "picklist" }), "dimension");
    assert.equal(categorizeField({ dataType: "text", semanticType: "text" }), "dimension");
    assert.equal(categorizeField({ dataType: "boolean", semanticType: "boolean" }), "dimension");
    assert.equal(categorizeField({ dataType: "varchar", semanticType: "email" }), "dimension");
  });

  test("getAvailableAggregations returns correct aggregations by category", () => {
    const measureAggs = getAvailableAggregations("measure");
    assert.deepEqual(measureAggs, ["sum", "avg", "min", "max", "count", "count_distinct"]);

    const dimAggs = getAvailableAggregations("dimension");
    assert.deepEqual(dimAggs, ["count", "count_distinct"]);

    const timeAggs = getAvailableAggregations("time");
    assert.deepEqual(timeAggs, ["count", "count_distinct"]);
  });

  test("createDefaultBuilderState initializes a clean state", () => {
    const state = createDefaultBuilderState("lead", "Leads");
    assert.equal(state.primaryEntityId, "lead");
    assert.equal(state.title, "Leads Report");
    assert.equal(state.chartType, "column");
    assert.equal(state.dimensions.length, 0);
    assert.equal(state.measures.length, 0);
    assert.equal(state.timeDimension, null);
    assert.equal(state.limit, 100);
  });

  test("validateBuilderState checks entity and title presence", () => {
    const state = createDefaultBuilderState("", "");
    state.title = "";
    const res = validateBuilderState(state);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.includes("Primary entity must be selected")));
    assert.ok(res.errors.some((e) => e.includes("Report title cannot be empty")));
  });

  test("validateBuilderState enforces Column/Bar requirements (dimension + measure)", () => {
    const state: ReportBuilderState = {
      title: "Pipeline Overview",
      primaryEntityId: "lead",
      chartType: "column",
      dimensions: [],
      measures: [],
      timeDimension: null,
      filters: [],
      sorting: [],
      limit: 100,
      slots: {},
    };

    let res = validateBuilderState(state);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.includes("requires at least one category dimension")));
    assert.ok(res.errors.some((e) => e.includes("requires at least one measure")));

    // Add dimension only
    state.dimensions.push({ fieldId: "lead.lead_stage_name", alias: "Stage" });
    res = validateBuilderState(state);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.includes("requires at least one measure")));

    // Add measure
    state.measures.push({ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" });
    res = validateBuilderState(state);
    assert.equal(res.valid, true);
    assert.equal(res.errors.length, 0);
  });

  test("validateBuilderState enforces Pie/Donut requirements (dimension + measure)", () => {
    const state: ReportBuilderState = {
      title: "Leads by Source",
      primaryEntityId: "lead",
      chartType: "pie",
      dimensions: [{ fieldId: "lead.source", alias: "Source" }],
      measures: [],
      timeDimension: null,
      filters: [],
      sorting: [],
      limit: 100,
      slots: {},
    };

    let res = validateBuilderState(state);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.includes("requires a value measure")));

    state.measures.push({ fieldId: "lead.id", aggregation: "count", alias: "Lead Count" });
    res = validateBuilderState(state);
    assert.equal(res.valid, true);
  });

  test("validateBuilderState enforces Line chart requirements (dimension/time + measure)", () => {
    const state: ReportBuilderState = {
      title: "Monthly Trend",
      primaryEntityId: "lead",
      chartType: "line",
      dimensions: [],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Leads" }],
      timeDimension: null,
      filters: [],
      sorting: [],
      limit: 100,
      slots: {},
    };

    let res = validateBuilderState(state);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.includes("requires a dimension or time axis")));

    state.timeDimension = { fieldId: "lead.created_at", grain: "month", alias: "Month" };
    res = validateBuilderState(state);
    assert.equal(res.valid, true);
  });

  test("validateBuilderState enforces Table requirement (at least 1 field)", () => {
    const state: ReportBuilderState = {
      title: "Lead Table",
      primaryEntityId: "lead",
      chartType: "table",
      dimensions: [],
      measures: [],
      timeDimension: null,
      filters: [],
      sorting: [],
      limit: 100,
      slots: {},
    };

    let res = validateBuilderState(state);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.includes("Table requires at least one dimension or measure")));

    state.dimensions.push({ fieldId: "lead.first_name", alias: "Name" });
    res = validateBuilderState(state);
    assert.equal(res.valid, true);
  });

  test("validateBuilderState rejects invalid measure aggregations and time grains", () => {
    const state: ReportBuilderState = {
      title: "Invalid Aggregation Test",
      primaryEntityId: "deal",
      chartType: "column",
      dimensions: [{ fieldId: "deal.pipeline", alias: "Pipeline" }],
      measures: [{ fieldId: "deal.amount", aggregation: "median" as any, alias: "Median Amount" }],
      timeDimension: { fieldId: "deal.closed_at", grain: "decade" as any, alias: "Closed" },
      filters: [],
      sorting: [],
      limit: 100,
      slots: {},
    };

    const res = validateBuilderState(state);
    assert.equal(res.valid, false);
    assert.ok(res.errors.some((e) => e.includes("Invalid aggregation 'median'")));
    assert.ok(res.errors.some((e) => e.includes("Invalid time grain 'decade'")));
  });

  test("buildReportSpecFromState maps state cleanly into canonical ReportSpec", () => {
    const state: ReportBuilderState = {
      id: "saved_rep_123",
      title: "Won Deals by Stage",
      primaryEntityId: "deal",
      chartType: "bar",
      dimensions: [{ fieldId: "deal.stage_name", alias: "Deal Stage" }],
      measures: [
        { fieldId: "deal.estimated_value", aggregation: "sum", alias: "Total Pipeline Value" },
        { fieldId: "deal.id", aggregation: "count_distinct", alias: "Unique Deals" },
      ],
      timeDimension: { fieldId: "deal.created_at", grain: "quarter", alias: "Creation Quarter" },
      filters: [
        { fieldId: "deal.is_won", operator: "equals", values: [true] },
      ],
      sorting: [{ fieldId: "deal.estimated_value", direction: "desc" }],
      limit: 250,
      slots: {
        categoryFieldId: "deal.stage_name",
        valueMeasureIndex: 0,
      },
    };

    const spec = buildReportSpecFromState(state);
    assert.equal(spec.id, "saved_rep_123");
    assert.equal(spec.title, "Won Deals by Stage");
    assert.equal(spec.primaryEntityId, "deal");
    assert.equal(spec.chartType, "bar");
    assert.equal(spec.limit, 250);

    assert.equal(spec.dimensions?.length, 1);
    assert.equal(spec.dimensions?.[0]?.fieldId, "deal.stage_name");
    assert.equal(spec.dimensions?.[0]?.alias, "Deal Stage");

    assert.equal(spec.measures.length, 2);
    assert.equal(spec.measures[0]?.fieldId, "deal.estimated_value");
    assert.equal(spec.measures[0]?.aggregation, "sum");
    assert.equal(spec.measures[0]?.alias, "Total Pipeline Value");
    assert.equal(spec.measures[1]?.fieldId, "deal.id");
    assert.equal(spec.measures[1]?.aggregation, "count_distinct");

    assert.equal(spec.timeDimension?.fieldId, "deal.created_at");
    assert.equal(spec.timeDimension?.grain, "quarter");

    assert.equal(spec.filters?.length, 1);
    assert.equal(spec.filters?.[0]?.fieldId, "deal.is_won");

    assert.equal(spec.sorting?.length, 1);
    assert.equal(spec.sorting?.[0]?.fieldId, "deal.estimated_value");
    assert.equal(spec.sorting?.[0]?.direction, "desc");
  });
});
