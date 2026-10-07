import test, { describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

describe("Phase E: Sidebar Report Builder Embedded Logic", () => {
  const sidebarPath = path.resolve(process.cwd(), "apps/sheets-addon/Sidebar.html");
  const sidebarHtml = fs.readFileSync(sidebarPath, "utf8");

  // Extract <script> content from Sidebar.html
  const scriptMatch = sidebarHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch && scriptMatch[1], "Sidebar.html must contain a <script> block");
  const scriptContent = scriptMatch[1];

  function createSidebarSandbox() {
    const elements: Record<string, any> = {};

    function getElement(id: string) {
      if (!elements[id]) {
        elements[id] = {
          id,
          value: "",
          textContent: "",
          innerHTML: "",
          style: { display: "none" },
          className: "",
          classList: {
            toggle: (cls: string, active: boolean) => {},
            add: (cls: string) => {},
            remove: (cls: string) => {},
          },
          appendChild: () => {},
          focus: () => {},
          scrollIntoView: () => {},
        };
      }
      return elements[id];
    }

    let lastPreviewRequest: any = null;
    let previewCallsCount = 0;

    const sandbox: Record<string, any> = {
      console: console,
      window: {
        onload: null,
      },
      document: {
        getElementById: (id: string) => getElement(id),
        createElement: (tag: string) => ({
          tagName: tag.toUpperCase(),
          className: "",
          innerHTML: "",
          style: {},
          appendChild: () => {},
          setAttribute: (name: string, value: string) => {},
        }),
      },
      google: {
        script: {
          run: {
            _successHandler: null as any,
            _failureHandler: null as any,
            withSuccessHandler: function (cb: any) {
              this._successHandler = cb;
              return this;
            },
            withFailureHandler: function (cb: any) {
              this._failureHandler = cb;
              return this;
            },
            listSavedReportsFromSidebar: () => {},
            saveReportFromSidebar: () => {},
            getSemanticCatalogFromSidebar: () => {},
            previewPostdataReportFromSidebar: function (req: any) {
              previewCallsCount++;
              lastPreviewRequest = req;
            },
          },
        },
      },
      escapeHtml: (s: any) => String(s || ""),
    };

    const context = vm.createContext(sandbox);
    vm.runInContext(scriptContent + "\n; globalThis.state = state;", context);

    return {
      context,
      elements,
      getPreviewStats: () => ({ lastPreviewRequest, previewCallsCount }),
    };
  }

  test("Sidebar.html script parses and executes in VM without syntax errors", () => {
    const { context } = createSidebarSandbox();
    assert.ok(context.state, "state object must be defined");
    assert.ok(context.state.builder, "state.builder must be defined");
    assert.equal(context.state.builder.chartType, "column");
  });

  test("categorizeFieldLocal correctly identifies time, measures, and dimensions in sidebar", () => {
    const { context } = createSidebarSandbox();

    assert.equal(context.categorizeFieldLocal({ dataType: "timestamp", semanticType: "datetime" }), "time");
    assert.equal(context.categorizeFieldLocal({ dataType: "integer", semanticType: "number" }), "measure");
    assert.equal(context.categorizeFieldLocal({ dataType: "numeric", semanticType: "currency" }), "measure");
    assert.equal(context.categorizeFieldLocal({ dataType: "varchar", semanticType: "picklist" }), "dimension");
    assert.equal(context.categorizeFieldLocal({ dataType: "boolean", semanticType: "boolean" }), "dimension");
  });

  test("builder state adds dimensions, measures, time and builds valid ReportSpec", () => {
    const { context } = createSidebarSandbox();

    // Mock catalog entities
    context.state.catalog = {
      entities: [
        {
          id: "lead",
          displayName: "Leads",
          fields: [
            { id: "lead.source", displayName: "Lead Source", dataType: "varchar", semanticType: "picklist" },
            { id: "lead.estimated_revenue", displayName: "Estimated Revenue", dataType: "numeric", semanticType: "currency" },
            { id: "lead.created_at", displayName: "Created At", dataType: "timestamp", semanticType: "datetime" },
          ],
          relationships: [],
        },
      ],
    };

    // Simulate entity selection
    context.state.selectedEntityId = "lead";
    context.buildAvailableFieldsList(context.state.catalog.entities[0]);

    // Check categorized fields
    assert.equal(context.state.categorizedFields.dimensions.length, 1);
    assert.equal(context.state.categorizedFields.measures.length, 1);
    assert.equal(context.state.categorizedFields.time.length, 1);

    // Add dimension
    context.toggleDimension("lead.source");
    assert.equal(context.state.builder.dimensions.length, 1);
    assert.equal(context.state.builder.dimensions[0].fieldId, "lead.source");

    // Add measure
    context.addMeasureField("lead.estimated_revenue");
    assert.equal(context.state.builder.measures.length, 1);
    assert.equal(context.state.builder.measures[0].fieldId, "lead.estimated_revenue");
    assert.equal(context.state.builder.measures[0].aggregation, "sum");

    // Select time dimension
    context.selectTimeDimension("lead.created_at");
    assert.ok(context.state.builder.timeDimension);
    assert.equal(context.state.builder.timeDimension.fieldId, "lead.created_at");
    assert.equal(context.state.builder.timeDimension.grain, "month");

    // Test chart switcher
    context.setBuilderChartType("bar");
    assert.equal(context.state.builder.chartType, "bar");

    // Test validation
    const isValid = context.validateBuilderStateLocal();
    assert.equal(isValid, true);

    // Build spec
    context.state.builder.title = "Lead Revenue by Source";
    const spec = context.buildReportSpecFromBuilder();
    assert.equal(spec.title, "Lead Revenue by Source");
    assert.equal(spec.primaryEntityId, "lead");
    assert.equal(spec.chartType, "bar");
    assert.equal(spec.dimensions?.length, 1);
    assert.equal(spec.measures?.length, 1);
    assert.equal(spec.timeDimension?.fieldId, "lead.created_at");
  });

  test("builder validation detects invalid or incomplete configurations", () => {
    const { context } = createSidebarSandbox();

    context.state.selectedEntityId = "lead";
    context.state.builder.chartType = "column";
    context.state.builder.dimensions = [];
    context.state.builder.measures = [];

    // Column needs at least 1 dim and 1 measure
    let isValid = context.validateBuilderStateLocal();
    assert.equal(isValid, false);

    // Add dimension only
    context.state.builder.dimensions.push({ fieldId: "lead.source", alias: "Source" });
    isValid = context.validateBuilderStateLocal();
    assert.equal(isValid, false);

    // Add measure -> now valid
    context.state.builder.measures.push({ fieldId: "lead.id", aggregation: "count", alias: "Total" });
    isValid = context.validateBuilderStateLocal();
    assert.equal(isValid, true);
  });

  test("Phase F: runBuilderPreview halts and makes no API call when invalid", () => {
    const { context, getPreviewStats } = createSidebarSandbox();
    context.state.connectionId = "conn_test_123";
    context.state.selectedEntityId = "lead";
    context.state.builder.chartType = "column";
    context.state.builder.dimensions = [];
    context.state.builder.measures = [];

    context.runBuilderPreview();
    const stats = getPreviewStats();
    assert.equal(stats.previewCallsCount, 0, "Must not make network request if configuration is invalid");
  });

  test("Phase F: runBuilderPreview sends canonical ReportSpec to bridge when valid", () => {
    const { context, getPreviewStats } = createSidebarSandbox();
    context.state.connectionId = "conn_test_123";
    context.state.selectedEntityId = "lead";
    context.state.builder.primaryEntityId = "lead";
    context.state.builder.chartType = "column";
    context.state.builder.dimensions = [{ fieldId: "lead.source", alias: "Source" }];
    context.state.builder.measures = [{ fieldId: "lead.id", aggregation: "count", alias: "Total Leads" }];

    context.runBuilderPreview();
    const stats = getPreviewStats();
    assert.equal(stats.previewCallsCount, 1, "Must make 1 bridge call when valid");
    assert.equal(stats.lastPreviewRequest.connectionId, "conn_test_123");
    assert.ok(stats.lastPreviewRequest.reportSpec, "Payload must include reportSpec");
    assert.equal(stats.lastPreviewRequest.reportSpec.primaryEntityId, "lead");
    assert.equal(stats.lastPreviewRequest.reportSpec.chartType, "column");
  });

  test("Phase F: onBuilderPreviewSuccess renders live visual representation and data table", () => {
    const { context, elements } = createSidebarSandbox();

    const spec = {
      title: "Lead by Source",
      chartType: "column",
      primaryEntityId: "lead",
      dimensions: [{ fieldId: "lead.source", alias: "Source" }],
      measures: [{ fieldId: "lead.id", aggregation: "count", alias: "Count" }],
    };

    const mockResult = {
      columns: [
        { name: "source", label: "Source", dataType: "varchar", semanticType: "picklist", fieldId: "lead.source" },
        { name: "count", label: "Count", dataType: "integer", semanticType: "number", fieldId: "lead.id" },
      ],
      rows: [
        ["Website", 45],
        ["Referral", 30],
      ],
      truncated: false,
      totalRowsReturned: 2,
      executionTimeMs: 18,
    };

    context.onBuilderPreviewSuccess(mockResult, spec);

    assert.ok(elements["builderPreviewResults"]);
    assert.equal(elements["builderPreviewResults"].style.display, "block");
    assert.ok(elements["builderVisualContainer"].innerHTML.includes("Website"));
    assert.ok(elements["builderVisualContainer"].innerHTML.includes("Referral"));
    assert.ok(elements["builderTableContainer"].innerHTML.includes("table"));
  });

  test("Phase F: onBuilderPreviewSuccess handles empty result cleanly", () => {
    const { context, elements } = createSidebarSandbox();

    const spec = { chartType: "table", primaryEntityId: "lead" };
    const emptyResult = {
      columns: [{ name: "id", label: "ID", dataType: "integer" }],
      rows: [],
      truncated: false,
      totalRowsReturned: 0,
      executionTimeMs: 5,
    };

    context.onBuilderPreviewSuccess(emptyResult, spec);
    assert.equal(elements["builderEmptyState"].style.display, "block");
    assert.equal(elements["builderVisualContainer"].style.display, "none");
  });

  test("Phase F: onBuilderPreviewError displays clean user message without credentials", () => {
    const { context, elements } = createSidebarSandbox();

    context.onBuilderPreviewError(new Error("Connection refused to postgres-db:5432"));
    assert.equal(elements["builderPreviewError"].style.display, "block");
    assert.ok(elements["builderPreviewErrorMsg"].textContent.includes("Connection refused"));
    // Ensure no raw secrets exist
    assert.equal(elements["builderPreviewErrorMsg"].textContent.includes("password="), false);
  });

  test("Phase G: Multi-Entity Field Discovery & Search across reachable entities", () => {
    const { context, elements } = createSidebarSandbox();

    // Mock catalog with Product -> Deal -> Pipeline Stage
    context.state.catalog = {
      entities: [
        {
          id: "product",
          displayName: "Product",
          fields: [
            { id: "product.name", displayName: "Product Name", dataType: "varchar", semanticType: "text" },
            { id: "product.code", displayName: "Product Code", dataType: "varchar", semanticType: "text" },
            { id: "product.price", displayName: "Product Price", dataType: "numeric", semanticType: "currency" },
          ],
          relationships: [
            {
              id: "product->deal",
              fromEntityId: "product",
              toEntityId: "deal",
              displayName: "Product Deal",
              joinType: "left",
              cardinality: "many-to-one",
              steps: [{ fromTable: "products", fromColumn: "deal_id", toTable: "deals", toColumn: "id" }],
            },
          ],
        },
        {
          id: "deal",
          displayName: "Deal",
          fields: [
            { id: "deal.name", displayName: "Deal Name", dataType: "varchar", semanticType: "text" },
            { id: "deal.estimated_value", displayName: "Estimated Value", dataType: "numeric", semanticType: "currency" },
          ],
          relationships: [
            {
              id: "deal->pipeline_stage",
              fromEntityId: "deal",
              toEntityId: "pipeline_stage",
              displayName: "Deal Stage",
              joinType: "left",
              cardinality: "many-to-one",
              steps: [{ fromTable: "deals", fromColumn: "pipeline_stage_id", toTable: "pipeline_stage", toColumn: "id" }],
            },
          ],
        },
        {
          id: "pipeline_stage",
          displayName: "Pipeline Stage",
          fields: [
            { id: "pipeline_stage.name", displayName: "Stage Name", dataType: "varchar", semanticType: "text" },
            { id: "pipeline_stage.order", displayName: "Stage Order", dataType: "integer", semanticType: "number" },
          ],
          relationships: [],
        },
        {
          id: "unrelated_entity",
          displayName: "Unrelated Entity",
          fields: [{ id: "unrelated.secret", displayName: "Secret Field", dataType: "varchar", semanticType: "text" }],
          relationships: [],
        },
      ],
    };

    // 1. Select Product as primary entity
    context.state.selectedEntityId = "product";
    context.buildAvailableFieldsList(context.state.catalog.entities[0]);

    // Verify all reachable fields are available
    const availableFieldIds = context.state.availableFields.map((f: any) => f.fieldId);
    assert.ok(availableFieldIds.includes("product.name"), "Product fields must be present");
    assert.ok(availableFieldIds.includes("deal.estimated_value"), "1-hop Deal fields must be present");
    assert.ok(availableFieldIds.includes("pipeline_stage.name"), "2-hop Pipeline Stage fields must be present");
    assert.ok(!availableFieldIds.includes("unrelated.secret"), "Unrelated entity fields must be excluded");

    // 2. Open Field Picker and Search for "stage"
    context.openFieldPicker("dimension");
    context.filterFieldPicker("stage");

    const containerHtml = elements["pickerItemsContainer"].innerHTML;
    assert.ok(containerHtml.includes("Stage Name"), "Search for 'stage' must find Stage Name");
    assert.ok(containerHtml.includes("Pipeline Stage"), "Must display Pipeline Stage group");

    // 3. Select Product Name + Pipeline Stage Name + SUM Deal Value
    context.onFieldSelectedFromPicker("product.name", undefined);
    context.onFieldSelectedFromPicker("pipeline_stage.name", "product->deal->deal->pipeline_stage");
    context.state.pickerMode = "measure";
    context.onFieldSelectedFromPicker("deal.estimated_value", "product->deal");

    assert.equal(context.state.builder.dimensions.length, 2);
    assert.equal(context.state.builder.measures.length, 1);
    assert.equal(context.state.builder.measures[0].fieldId, "deal.estimated_value");
    assert.equal(context.state.builder.measures[0].aggregation, "sum");

    // 4. Build ReportSpec
    const spec = context.buildReportSpecFromBuilder();
    assert.equal(spec.primaryEntityId, "product");
    assert.equal(spec.dimensions?.length, 2);
    assert.equal(spec.dimensions?.[0].fieldId, "product.name");
    assert.equal(spec.dimensions?.[1].fieldId, "pipeline_stage.name");
    assert.equal(spec.measures.length, 1);
    assert.equal(spec.measures[0].fieldId, "deal.estimated_value");
  });

  test("Phase G: UI Interaction Lifecycle — Step-by-Step Multi-Entity Accumulation (Tests 1-6)", () => {
    const { context, elements } = createSidebarSandbox();

    context.state.catalog = {
      entities: [
        {
          id: "product",
          displayName: "Product",
          fields: [
            { id: "product.name", displayName: "Product Name", dataType: "varchar", semanticType: "text" },
            { id: "product.code", displayName: "Product Code", dataType: "varchar", semanticType: "text" },
            { id: "product.price", displayName: "Product Price", dataType: "numeric", semanticType: "currency" },
          ],
          relationships: [
            {
              id: "product->deal",
              fromEntityId: "product",
              toEntityId: "deal",
              displayName: "Product Deal",
              joinType: "left",
              cardinality: "many-to-one",
              steps: [{ fromTable: "products", fromColumn: "deal_id", toTable: "deals", toColumn: "id" }],
            },
          ],
        },
        {
          id: "deal",
          displayName: "Deal",
          fields: [
            { id: "deal.name", displayName: "Deal Name", dataType: "varchar", semanticType: "text" },
            { id: "deal.estimated_value", displayName: "Estimated Value", dataType: "numeric", semanticType: "currency" },
          ],
          relationships: [
            {
              id: "deal->pipeline_stage",
              fromEntityId: "deal",
              toEntityId: "pipeline_stage",
              displayName: "Deal Stage",
              joinType: "left",
              cardinality: "many-to-one",
              steps: [{ fromTable: "deals", fromColumn: "pipeline_stage_id", toTable: "pipeline_stage", toColumn: "id" }],
            },
          ],
        },
        {
          id: "pipeline_stage",
          displayName: "Pipeline Stage",
          fields: [
            { id: "pipeline_stage.name", displayName: "Stage Name", dataType: "varchar", semanticType: "text" },
            { id: "pipeline_stage.order", displayName: "Stage Order", dataType: "integer", semanticType: "number" },
          ],
          relationships: [],
        },
      ],
    };

    // Step 0: User selects Primary Entity: Product
    context.document.getElementById("entitySelect").value = "product";
    context.onEntityChange();
    assert.equal(context.state.builder.primaryEntityId, "product");
    assert.equal(context.state.selectedEntityId, "product");

    // Clear default measure so we can test clean accumulation
    context.state.builder.measures = [];
    context.state.builder.dimensions = [];

    // --- TEST 1: Add Product.Name ---
    context.openFieldPicker("dimension");
    assert.equal(elements["fieldPickerModal"].style.display, "block");
    context.onFieldSelectedFromPicker("product.name", undefined);
    assert.equal(elements["fieldPickerModal"].style.display, "none", "Picker must close on selection");
    assert.equal(context.state.builder.dimensions.length, 1);
    assert.equal(context.state.builder.dimensions[0].fieldId, "product.name");
    assert.equal(context.state.builder.primaryEntityId, "product", "Primary Entity MUST remain product");

    // Verify Chip Rendering has Entity Badge
    assert.ok(elements["dimensionChips"].innerHTML.includes("Product"), "Chip must display Product entity badge");
    assert.ok(elements["dimensionChips"].innerHTML.includes("Product Name"), "Chip must display field name");

    // --- TEST 2: Add PipelineStage.Name (2nd dimension from related entity) ---
    context.openFieldPicker("dimension");
    assert.equal(elements["fieldPickerModal"].style.display, "block");
    context.onFieldSelectedFromPicker("pipeline_stage.name", "product->deal->deal->pipeline_stage");
    assert.equal(elements["fieldPickerModal"].style.display, "none");

    assert.equal(context.state.builder.dimensions.length, 2, "Dimensions must accumulate to 2");
    assert.equal(context.state.builder.dimensions[0].fieldId, "product.name");
    assert.equal(context.state.builder.dimensions[1].fieldId, "pipeline_stage.name");
    assert.equal(context.state.builder.primaryEntityId, "product", "Primary entity MUST NOT change when selecting related field");

    // Verify chips contain both Product and Pipeline Stage entity badges
    assert.ok(elements["dimensionChips"].innerHTML.includes("Pipeline Stage"), "Chip must display Pipeline Stage entity badge");

    // --- TEST 3: Add Deal.EstimatedValue SUM (Measure from related entity) ---
    context.openFieldPicker("measure");
    assert.equal(elements["fieldPickerModal"].style.display, "block");
    context.onFieldSelectedFromPicker("deal.estimated_value", "product->deal");
    assert.equal(elements["fieldPickerModal"].style.display, "none");

    assert.equal(context.state.builder.measures.length, 1, "Measures must contain 1 item");
    assert.equal(context.state.builder.measures[0].fieldId, "deal.estimated_value");
    assert.equal(context.state.builder.measures[0].aggregation, "sum");
    assert.equal(context.state.builder.dimensions.length, 2, "Dimensions MUST still contain both previous dimensions");
    assert.equal(context.state.builder.primaryEntityId, "product");
    assert.ok(elements["measureChips"].innerHTML.includes("Deal"), "Measure chip must display Deal entity badge");

    // --- TEST 4: Remove PipelineStage.Name chip ---
    context.removeDimensionChip(1); // removes index 1 (pipeline_stage.name)
    assert.equal(context.state.builder.dimensions.length, 1);
    assert.equal(context.state.builder.dimensions[0].fieldId, "product.name", "Product.Name MUST remain after removing PipelineStage");
    assert.equal(context.state.builder.measures.length, 1, "Measures MUST remain");

    // Re-add Pipeline Stage Name for subsequent tests
    context.openFieldPicker("dimension");
    context.onFieldSelectedFromPicker("pipeline_stage.name", "product->deal->deal->pipeline_stage");
    assert.equal(context.state.builder.dimensions.length, 2);

    // --- TEST 5: Change Chart Type ---
    context.setBuilderChartType("column");
    assert.equal(context.state.builder.chartType, "column");
    assert.equal(context.state.builder.dimensions.length, 2, "Dimensions must remain unchanged when changing chart type");
    assert.equal(context.state.builder.measures.length, 1, "Measures must remain unchanged when changing chart type");
    assert.equal(context.state.builder.primaryEntityId, "product");

    // --- TEST 6: Open and Close field picker without selecting ---
    context.openFieldPicker("dimension");
    assert.equal(elements["fieldPickerModal"].style.display, "block");
    context.closeFieldPicker();
    assert.equal(elements["fieldPickerModal"].style.display, "none");
    assert.equal(context.state.builder.dimensions.length, 2, "Dimensions must remain after closing picker");
    assert.equal(context.state.builder.measures.length, 1, "Measures must remain after closing picker");
    assert.equal(context.state.builder.primaryEntityId, "product");

    // Verify Final ReportSpec Output
    const spec = context.buildReportSpecFromBuilder();
    assert.equal(spec.primaryEntityId, "product");
    assert.equal(spec.chartType, "column");
    assert.deepEqual(
      spec.dimensions?.map((d: any) => d.fieldId),
      ["product.name", "pipeline_stage.name"]
    );
    assert.equal(spec.measures[0].fieldId, "deal.estimated_value");
    assert.equal(spec.measures[0].aggregation, "sum");
  });

  test("Phase G: AI -> Builder loads multi-entity ReportSpec cleanly", () => {
    const { context } = createSidebarSandbox();

    context.state.catalog = {
      entities: [
        {
          id: "lead",
          displayName: "Lead",
          fields: [
            { id: "lead.source_name", displayName: "Lead Source", dataType: "varchar", semanticType: "picklist" },
            { id: "lead.id", displayName: "Lead ID", dataType: "bigint", semanticType: "identifier" },
          ],
          relationships: [
            {
              id: "lead->user",
              fromEntityId: "lead",
              toEntityId: "user",
              displayName: "Lead Owner",
              joinType: "left",
              cardinality: "many-to-one",
              steps: [{ fromTable: "leads", fromColumn: "owner_id", toTable: "users", toColumn: "id" }],
            },
          ],
        },
        {
          id: "user",
          displayName: "User / Owner",
          fields: [
            { id: "user.first_name", displayName: "First Name", dataType: "varchar", semanticType: "text" },
          ],
          relationships: [],
        },
      ],
    };

    const aiSpec = {
      id: "ai_spec_multi",
      title: "Leads by Owner and Source",
      primaryEntityId: "lead",
      chartType: "column",
      dimensions: [
        { fieldId: "lead.source_name", alias: "Lead Source" },
        { fieldId: "user.first_name", relationshipPathId: "lead->user", alias: "Owner First Name" },
      ],
      measures: [
        { fieldId: "lead.id", aggregation: "count", alias: "Total Leads" },
      ],
      limit: 50,
    };

    context.loadSpecIntoBuilder(aiSpec, "Leads by Owner and Source");

    assert.equal(context.state.builder.primaryEntityId, "lead");
    assert.equal(context.state.builder.dimensions.length, 2);
    assert.equal(context.state.builder.dimensions[1].fieldId, "user.first_name");
    assert.equal(context.state.builder.measures.length, 1);
  });
});
