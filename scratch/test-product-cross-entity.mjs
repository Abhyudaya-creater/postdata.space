import { getReachableEntities, getReachableFields } from "../dist/packages/shared/src/report-builder.js";
import { KylasSemanticCatalogBuilder } from "../dist/services/api/src/semantic/kylas-catalog-builder.js";
import { sampleSchemaCatalog } from "../dist/tests/fixtures/sample-schema.js";

async function main() {
  console.log("=== Testing Product Multi-Entity Reporting Flow ===");

  // 1. Build catalog using sampleSchemaCatalog (with deals_products)
  console.log("1. Building Semantic Catalog...");
  const catalog = KylasSemanticCatalogBuilder.build(sampleSchemaCatalog);
  console.log(`Loaded catalog with ${catalog.entities.length} entities: ${catalog.entities.map(e => e.id).join(", ")}`);

  // 2. Discover Reachable Entities from Product
  console.log("\n2. Discovering Reachable Entities from Product...");
  const reachable = getReachableEntities(catalog, "product", 4);
  console.log(`Reachable from Product (${reachable.length} entities):`);
  reachable.forEach(r => {
    console.log(` - [${r.entityId}] distance=${r.distance} path=${r.pathLabel} pathId=${r.relationshipPath?.id}`);
  });

  // Verify key entities are reachable
  const dealReachable = reachable.find(r => r.entityId === "deal");
  const stageReachable = reachable.find(r => r.entityId === "pipeline_stage");
  const leadReachable = reachable.find(r => r.entityId === "lead");

  if (!dealReachable || !stageReachable) {
    console.error("FAIL: Deal or Pipeline Stage not reachable from Product!");
    process.exit(1);
  }
  console.log("PASS: Deal and Pipeline Stage are reachable from Product!");

  // 3. Search for "stage"
  console.log("\n3. Searching available fields for 'stage'...");
  const fields = getReachableFields(catalog, "product", 4);
  console.log(`Total fields available for Product: ${fields.length}`);
  const stageFields = fields.filter(f => f.displayName.toLowerCase().includes("stage") || f.entityDisplayName.toLowerCase().includes("stage"));
  console.log(`Found ${stageFields.length} stage fields:`);
  stageFields.forEach(f => {
    console.log(` - ${f.displayName} (${f.fieldId}) on [${f.entityDisplayName}] relPathId=${f.relationshipPathId}`);
  });

  const stageField = stageFields.find(f => f.fieldId.endsWith(".name") || f.fieldId === "pipeline_stage.name") || stageFields[0];
  const dealValueField = fields.find(f => f.fieldId === "deal.estimated_value");

  console.log(`Selected stage field: ${stageField.displayName} (${stageField.fieldId}) path=${stageField.relationshipPathId}`);
  console.log(`Selected measure field: ${dealValueField.displayName} (${dealValueField.fieldId}) path=${dealValueField.relationshipPathId}`);

  // 4. Compile and Plan Multi-Entity Query
  console.log("\n4. Compiling Multi-Entity ReportSpec (Product Name + Pipeline Stage + SUM Deal Value)...");
  const spec = {
    id: "test_product_multi_entity",
    title: "Product Revenue by Pipeline Stage",
    primaryEntityId: "product",
    chartType: "column",
    dimensions: [
      { fieldId: "product.name", alias: "Product Name" },
      { fieldId: stageField.fieldId, relationshipPathId: stageField.relationshipPathId, alias: "Pipeline Stage Name" }
    ],
    measures: [
      { fieldId: dealValueField.fieldId, relationshipPathId: dealValueField.relationshipPathId, aggregation: "sum", alias: "Total Deal Value" }
    ],
    limit: 10
  };

  const { ReportSpecCompiler } = await import("../dist/services/api/src/ai/reportspec-compiler.js");
  const { QueryPlanner } = await import("../dist/services/api/src/reporting/query-planner.js");
  const { SqlRenderer } = await import("../dist/services/api/src/reporting/sql-renderer.js");

  const compilation = ReportSpecCompiler.compile(spec, catalog);
  if (!compilation.valid) {
    console.error("Compilation failed:", compilation.errors);
    process.exit(1);
  }
  console.log("PASS: ReportSpec Compilation succeeded!");

  const plan = QueryPlanner.plan(compilation.resolved);
  console.log("Joins count:", plan.joins.length);
  plan.joins.forEach(j => {
    console.log(` - ${j.joinType} JOIN ${j.schema}.${j.table} AS ${j.alias} ON ${j.on.map(o => `${o.leftTableAlias}.${o.leftColumn} = ${o.rightTableAlias}.${o.rightColumn}`).join(" AND ")}`);
  });

  const sql = SqlRenderer.render(plan, true);
  console.log("\nRendered SQL:\n", sql);

  if (!sql.includes("deals_products") || !sql.includes("deals") || !sql.includes("pipeline_stage")) {
    console.error("FAIL: SQL missing required join tables!");
    process.exit(1);
  }

  console.log("\n>>> ALL MULTI-ENTITY POSTDATA CHECKS VERIFIED AND PASSED! <<<");
}

main().catch(err => {
  console.error("FATAL ERROR:", err);
  process.exit(1);
});
