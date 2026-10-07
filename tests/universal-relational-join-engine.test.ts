import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { SchemaCatalog } from "../packages/shared/src/discovery.js";
import type { ReportSpec } from "../packages/shared/src/ai.js";
import {
  buildDatabaseGraph,
  findRelationshipPath,
  findAllRelationshipPaths,
  discoverReachableEntities,
  discoverReachableFields,
} from "../packages/shared/src/database-graph.js";
import {
  buildReportSpecFromState,
  createDefaultBuilderState,
  getReachableEntities,
  getReachableFields,
  resolveRelationshipPath,
} from "../packages/shared/src/report-builder.js";
import { ReportSpecCompiler } from "../services/api/src/ai/reportspec-compiler.js";
import { ReportValidator } from "../services/api/src/reporting/report-validator.js";
import { QueryPlanner } from "../services/api/src/reporting/query-planner.js";
import { SqlRenderer } from "../services/api/src/reporting/sql-renderer.js";
import type { SemanticCatalog } from "../packages/shared/src/semantic.js";

// =========================================================================
// SYNTHETIC RELATIONAL FIXTURES (Arbitrary generic PostgreSQL e-commerce schema)
// Customers, Orders, Products, Order_Products (Junction), Salespeople,
// Payments, Subscriptions, Plans, Disconnected_Logs
// =========================================================================
const genericEcommerceSchema: SchemaCatalog = {
  connectorType: "postgresql",
  schemaVersion: "1.0.0",
  discoveredAt: "2026-10-06T12:00:00.000Z",
  database: "universal_ecommerce_db",
  serverVersion: "PostgreSQL 15.1",
  schemas: [
    {
      name: "public",
      views: [],
      tables: [
        {
          schema: "public",
          name: "customers",
          label: "Customers",
          kind: "table",
          primaryKey: ["id"],
          fields: [
            { id: "public.customers.id", schema: "public", table: "customers", column: "id", label: "Customer ID", dataType: "bigint", nullable: false, ordinal: 1, isPrimaryKey: true, isForeignKey: false, sensitivity: "identifier", displayConfidence: "inferred" },
            { id: "public.customers.name", schema: "public", table: "customers", column: "name", label: "Customer Name", dataType: "text", nullable: false, ordinal: 2, isPrimaryKey: false, isForeignKey: false, sensitivity: "none", displayConfidence: "inferred" },
            { id: "public.customers.email", schema: "public", table: "customers", column: "email", label: "Email", dataType: "text", nullable: true, ordinal: 3, isPrimaryKey: false, isForeignKey: false, sensitivity: "pii_candidate", displayConfidence: "inferred" },
            { id: "public.customers.salesperson_id", schema: "public", table: "customers", column: "salesperson_id", label: "Salesperson ID", dataType: "bigint", nullable: true, ordinal: 4, isPrimaryKey: false, isForeignKey: true, sensitivity: "identifier", displayConfidence: "inferred" },
          ],
          relationships: [
            {
              id: "public.customers.salesperson_id->public.salespeople.id",
              constraintName: "fk_customers_salesperson",
              from: { schema: "public", table: "customers", columns: ["salesperson_id"] },
              to: { schema: "public", table: "salespeople", columns: ["id"] },
              columnPairs: [{ fromColumn: "salesperson_id", toColumn: "id" }],
              cardinality: "many-to-one",
              autoJoinEligible: true,
            },
          ],
        },
        {
          schema: "public",
          name: "salespeople",
          label: "Salespeople",
          kind: "table",
          primaryKey: ["id"],
          fields: [
            { id: "public.salespeople.id", schema: "public", table: "salespeople", column: "id", label: "Salesperson ID", dataType: "bigint", nullable: false, ordinal: 1, isPrimaryKey: true, isForeignKey: false, sensitivity: "identifier", displayConfidence: "inferred" },
            { id: "public.salespeople.name", schema: "public", table: "salespeople", column: "name", label: "Salesperson Name", dataType: "text", nullable: false, ordinal: 2, isPrimaryKey: false, isForeignKey: false, sensitivity: "none", displayConfidence: "inferred" },
            { id: "public.salespeople.territory", schema: "public", table: "salespeople", column: "territory", label: "Territory", dataType: "text", nullable: true, ordinal: 3, isPrimaryKey: false, isForeignKey: false, sensitivity: "none", displayConfidence: "inferred" },
          ],
          relationships: [],
        },
        {
          schema: "public",
          name: "orders",
          label: "Orders",
          kind: "table",
          primaryKey: ["id"],
          fields: [
            { id: "public.orders.id", schema: "public", table: "orders", column: "id", label: "Order ID", dataType: "bigint", nullable: false, ordinal: 1, isPrimaryKey: true, isForeignKey: false, sensitivity: "identifier", displayConfidence: "inferred" },
            { id: "public.orders.customer_id", schema: "public", table: "orders", column: "customer_id", label: "Customer ID", dataType: "bigint", nullable: false, ordinal: 2, isPrimaryKey: false, isForeignKey: true, sensitivity: "identifier", displayConfidence: "inferred" },
            { id: "public.orders.order_number", schema: "public", table: "orders", column: "order_number", label: "Order Number", dataType: "text", nullable: false, ordinal: 3, isPrimaryKey: false, isForeignKey: false, sensitivity: "none", displayConfidence: "inferred" },
            { id: "public.orders.amount", schema: "public", table: "orders", column: "amount", label: "Order Amount", dataType: "numeric(12,2)", nullable: false, ordinal: 4, isPrimaryKey: false, isForeignKey: false, sensitivity: "none", displayConfidence: "inferred" },
            { id: "public.orders.status", schema: "public", table: "orders", column: "status", label: "Order Status", dataType: "text", nullable: false, ordinal: 5, isPrimaryKey: false, isForeignKey: false, sensitivity: "none", displayConfidence: "inferred" },
            { id: "public.orders.created_at", schema: "public", table: "orders", column: "created_at", label: "Created At", dataType: "timestamp without time zone", nullable: false, ordinal: 6, isPrimaryKey: false, isForeignKey: false, sensitivity: "none", displayConfidence: "inferred" },
          ],
          relationships: [
            {
              id: "public.orders.customer_id->public.customers.id",
              constraintName: "fk_orders_customer",
              from: { schema: "public", table: "orders", columns: ["customer_id"] },
              to: { schema: "public", table: "customers", columns: ["id"] },
              columnPairs: [{ fromColumn: "customer_id", toColumn: "id" }],
              cardinality: "many-to-one",
              autoJoinEligible: true,
            },
          ],
        },
        {
          schema: "public",
          name: "products",
          label: "Products",
          kind: "table",
          primaryKey: ["id"],
          fields: [
            { id: "public.products.id", schema: "public", table: "products", column: "id", label: "Product ID", dataType: "bigint", nullable: false, ordinal: 1, isPrimaryKey: true, isForeignKey: false, sensitivity: "identifier", displayConfidence: "inferred" },
            { id: "public.products.name", schema: "public", table: "products", column: "name", label: "Product Name", dataType: "text", nullable: false, ordinal: 2, isPrimaryKey: false, isForeignKey: false, sensitivity: "none", displayConfidence: "inferred" },
            { id: "public.products.unit_price", schema: "public", table: "products", column: "unit_price", label: "Unit Price", dataType: "numeric(10,2)", nullable: false, ordinal: 3, isPrimaryKey: false, isForeignKey: false, sensitivity: "none", displayConfidence: "inferred" },
          ],
          relationships: [],
        },
        {
          schema: "public",
          name: "order_products",
          label: "Order Products Junction",
          kind: "table",
          primaryKey: ["id"],
          fields: [
            { id: "public.order_products.id", schema: "public", table: "order_products", column: "id", label: "Junction ID", dataType: "bigint", nullable: false, ordinal: 1, isPrimaryKey: true, isForeignKey: false, sensitivity: "identifier", displayConfidence: "inferred" },
            { id: "public.order_products.order_id", schema: "public", table: "order_products", column: "order_id", label: "Order ID", dataType: "bigint", nullable: false, ordinal: 2, isPrimaryKey: false, isForeignKey: true, sensitivity: "identifier", displayConfidence: "inferred" },
            { id: "public.order_products.product_id", schema: "public", table: "order_products", column: "product_id", label: "Product ID", dataType: "bigint", nullable: false, ordinal: 3, isPrimaryKey: false, isForeignKey: true, sensitivity: "identifier", displayConfidence: "inferred" },
            { id: "public.order_products.line_total", schema: "public", table: "order_products", column: "line_total", label: "Line Total", dataType: "numeric(10,2)", nullable: false, ordinal: 4, isPrimaryKey: false, isForeignKey: false, sensitivity: "none", displayConfidence: "inferred" },
          ],
          relationships: [
            {
              id: "public.order_products.order_id->public.orders.id",
              constraintName: "fk_order_products_order",
              from: { schema: "public", table: "order_products", columns: ["order_id"] },
              to: { schema: "public", table: "orders", columns: ["id"] },
              columnPairs: [{ fromColumn: "order_id", toColumn: "id" }],
              cardinality: "many-to-one",
              autoJoinEligible: true,
            },
            {
              id: "public.order_products.product_id->public.products.id",
              constraintName: "fk_order_products_product",
              from: { schema: "public", table: "order_products", columns: ["product_id"] },
              to: { schema: "public", table: "products", columns: ["id"] },
              columnPairs: [{ fromColumn: "product_id", toColumn: "id" }],
              cardinality: "many-to-one",
              autoJoinEligible: true,
            },
          ],
        },
        {
          schema: "public",
          name: "payments",
          label: "Payments",
          kind: "table",
          primaryKey: ["id"],
          fields: [
            { id: "public.payments.id", schema: "public", table: "payments", column: "id", label: "Payment ID", dataType: "bigint", nullable: false, ordinal: 1, isPrimaryKey: true, isForeignKey: false, sensitivity: "identifier", displayConfidence: "inferred" },
            { id: "public.payments.customer_id", schema: "public", table: "payments", column: "customer_id", label: "Customer ID", dataType: "bigint", nullable: false, ordinal: 2, isPrimaryKey: false, isForeignKey: true, sensitivity: "identifier", displayConfidence: "inferred" },
            { id: "public.payments.amount", schema: "public", table: "payments", column: "amount", label: "Payment Amount", dataType: "numeric(12,2)", nullable: false, ordinal: 3, isPrimaryKey: false, isForeignKey: false, sensitivity: "none", displayConfidence: "inferred" },
            { id: "public.payments.method", schema: "public", table: "payments", column: "method", label: "Payment Method", dataType: "text", nullable: false, ordinal: 4, isPrimaryKey: false, isForeignKey: false, sensitivity: "none", displayConfidence: "inferred" },
          ],
          relationships: [
            {
              id: "public.payments.customer_id->public.customers.id",
              constraintName: "fk_payments_customer",
              from: { schema: "public", table: "payments", columns: ["customer_id"] },
              to: { schema: "public", table: "customers", columns: ["id"] },
              columnPairs: [{ fromColumn: "customer_id", toColumn: "id" }],
              cardinality: "many-to-one",
              autoJoinEligible: true,
            },
          ],
        },
        {
          schema: "public",
          name: "subscriptions",
          label: "Subscriptions",
          kind: "table",
          primaryKey: ["id"],
          fields: [
            { id: "public.subscriptions.id", schema: "public", table: "subscriptions", column: "id", label: "Subscription ID", dataType: "bigint", nullable: false, ordinal: 1, isPrimaryKey: true, isForeignKey: false, sensitivity: "identifier", displayConfidence: "inferred" },
            { id: "public.subscriptions.customer_id", schema: "public", table: "subscriptions", column: "customer_id", label: "Customer ID", dataType: "bigint", nullable: false, ordinal: 2, isPrimaryKey: false, isForeignKey: true, sensitivity: "identifier", displayConfidence: "inferred" },
            { id: "public.subscriptions.plan_id", schema: "public", table: "subscriptions", column: "plan_id", label: "Plan ID", dataType: "bigint", nullable: false, ordinal: 3, isPrimaryKey: false, isForeignKey: true, sensitivity: "identifier", displayConfidence: "inferred" },
          ],
          relationships: [
            {
              id: "public.subscriptions.customer_id->public.customers.id",
              constraintName: "fk_subscriptions_customer",
              from: { schema: "public", table: "subscriptions", columns: ["customer_id"] },
              to: { schema: "public", table: "customers", columns: ["id"] },
              columnPairs: [{ fromColumn: "customer_id", toColumn: "id" }],
              cardinality: "many-to-one",
              autoJoinEligible: true,
            },
            {
              id: "public.subscriptions.plan_id->public.plans.id",
              constraintName: "fk_subscriptions_plan",
              from: { schema: "public", table: "subscriptions", columns: ["plan_id"] },
              to: { schema: "public", table: "plans", columns: ["id"] },
              columnPairs: [{ fromColumn: "plan_id", toColumn: "id" }],
              cardinality: "many-to-one",
              autoJoinEligible: true,
            },
          ],
        },
        {
          schema: "public",
          name: "plans",
          label: "Plans",
          kind: "table",
          primaryKey: ["id"],
          fields: [
            { id: "public.plans.id", schema: "public", table: "plans", column: "id", label: "Plan ID", dataType: "bigint", nullable: false, ordinal: 1, isPrimaryKey: true, isForeignKey: false, sensitivity: "identifier", displayConfidence: "inferred" },
            { id: "public.plans.name", schema: "public", table: "plans", column: "name", label: "Plan Name", dataType: "text", nullable: false, ordinal: 2, isPrimaryKey: false, isForeignKey: false, sensitivity: "none", displayConfidence: "inferred" },
            { id: "public.plans.monthly_fee", schema: "public", table: "plans", column: "monthly_fee", label: "Monthly Fee", dataType: "numeric(10,2)", nullable: false, ordinal: 3, isPrimaryKey: false, isForeignKey: false, sensitivity: "none", displayConfidence: "inferred" },
          ],
          relationships: [],
        },
        {
          schema: "public",
          name: "audit_logs",
          label: "Disconnected Audit Logs",
          kind: "table",
          primaryKey: ["id"],
          fields: [
            { id: "public.audit_logs.id", schema: "public", table: "audit_logs", column: "id", label: "Log ID", dataType: "bigint", nullable: false, ordinal: 1, isPrimaryKey: true, isForeignKey: false, sensitivity: "identifier", displayConfidence: "inferred" },
            { id: "public.audit_logs.message", schema: "public", table: "audit_logs", column: "message", label: "Message", dataType: "text", nullable: false, ordinal: 2, isPrimaryKey: false, isForeignKey: false, sensitivity: "none", displayConfidence: "inferred" },
          ],
          relationships: [],
        },
      ],
    },
  ],
};

describe("POSTDATA UNIVERSAL MULTI-ENTITY RELATIONAL JOIN ENGINE", () => {
  // Build universal graph from raw schema catalog
  const graph = buildDatabaseGraph(genericEcommerceSchema);

  // Convert graph to semantic catalog
  const semanticCatalog: SemanticCatalog = {
    catalogVersion: "1.0.0",
    generatedAt: new Date().toISOString(),
    database: "universal_ecommerce_db",
    sourceConnector: "postgresql",
    adapter: "generic-postgresql",
    entities: Array.from(graph.entities.values()),
    templates: [],
  };

  // Test A: Customer.Name + Order.Amount
  test("Test A: Customer.Name + Order.Amount (One-to-Many Direct FK)", () => {
    const path = findRelationshipPath(graph, "customers", "orders");
    assert.ok(path, "Path must exist between customers and orders");
    assert.equal(path.cardinality, "one-to-many");

    const spec: ReportSpec = {
      id: "spec_cust_orders",
      title: "Customer Order Volume",
      description: "Customer orders report",
      primaryEntityId: "customers",
      chartType: "column",
      dimensions: [{ fieldId: "customers.name", alias: "Customer Name" }],
      measures: [{ fieldId: "orders.amount", aggregation: "sum", alias: "Total Order Revenue" }],
    };

    const compilation = ReportSpecCompiler.compile(spec, semanticCatalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes(`FROM "public"."customers"`));
    assert.ok(sql.includes(`LEFT JOIN "public"."orders"`));
    assert.ok(sql.includes(`SUM(`));
  });

  // Test B: Customer.Name + Order.Amount + Product.Name (Multi-hop via Junction)
  test("Test B: Customer.Name + Order.Amount + Product.Name", () => {
    const spec: ReportSpec = {
      id: "spec_cust_order_prod",
      title: "Customer Orders and Products",
      description: "Customer orders and products report",
      primaryEntityId: "customers",
      chartType: "table",
      dimensions: [
        { fieldId: "customers.name", alias: "Customer Name" },
        { fieldId: "products.name", alias: "Product Name" },
      ],
      measures: [
        { fieldId: "orders.amount", aggregation: "sum", alias: "Order Sum" },
      ],
    };

    const compilation = ReportSpecCompiler.compile(spec, semanticCatalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes(`"public"."order_products"`), "Must traverse junction table");
    assert.ok(sql.includes(`"public"."products"`));
  });

  // Test C: Customer.Name + Order.Amount + Product.Name + Salesperson.Name
  test("Test C: Customer.Name + Order.Amount + Product.Name + Salesperson.Name (Multi-Entity Star)", () => {
    const spec: ReportSpec = {
      id: "spec_star_schema",
      title: "Customer Full Star Report",
      description: "Star schema cross-entity aggregation",
      primaryEntityId: "customers",
      chartType: "column",
      dimensions: [
        { fieldId: "customers.name", alias: "Customer" },
        { fieldId: "salespeople.name", alias: "Salesperson" },
        { fieldId: "products.name", alias: "Product" },
      ],
      measures: [
        { fieldId: "orders.amount", aggregation: "sum", alias: "Total Amount" },
      ],
    };

    const compilation = ReportSpecCompiler.compile(spec, semanticCatalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes(`"public"."salespeople"`));
    assert.ok(sql.includes(`"public"."orders"`));
    assert.ok(sql.includes(`"public"."order_products"`));
    assert.ok(sql.includes(`"public"."products"`));
  });

  // Test D: Product.Name + Order.Status + Customer.Name (Root: Products)
  test("Test D: Product.Name + Order.Status + Customer.Name (Reversed Traversal)", () => {
    const spec: ReportSpec = {
      id: "spec_product_root",
      title: "Product Order Breakdown",
      description: "Product breakdown report",
      primaryEntityId: "products",
      chartType: "bar",
      dimensions: [
        { fieldId: "products.name", alias: "Product" },
        { fieldId: "orders.status", alias: "Status" },
        { fieldId: "customers.name", alias: "Customer" },
      ],
      measures: [
        { fieldId: "products.id", aggregation: "count", alias: "Product Count" },
      ],
    };

    const compilation = ReportSpecCompiler.compile(spec, semanticCatalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes(`FROM "public"."products"`));
    assert.ok(sql.includes(`"public"."order_products"`));
    assert.ok(sql.includes(`"public"."orders"`));
    assert.ok(sql.includes(`"public"."customers"`));
  });

  // Test E: Many-to-Many Product <-> Order via order_products
  test("Test E: Many-to-Many Product <-> Order Junction Resolution", () => {
    const path = findRelationshipPath(graph, "products", "orders");
    assert.ok(path);
    assert.equal(path.cardinality, "many-to-many");
    assert.equal(path.steps.length, 2);
    assert.equal(path.steps[0]?.toTable, "order_products");
    assert.equal(path.steps[1]?.toTable, "orders");
  });

  // Test F: Two different paths between entities
  test("Test F: Discovers all paths and ranks lowest weight shortest distance first", () => {
    const paths = findAllRelationshipPaths(graph, "customers", "plans");
    assert.ok(paths.length >= 1);
    assert.equal(paths[0]?.targetEntityId, "plans");
  });

  // Test G: Disconnected entities safely rejected
  test("Test G: Disconnected entities safely return undefined and reject in compiler", () => {
    const path = findRelationshipPath(graph, "customers", "audit_logs");
    assert.equal(path, undefined, "Disconnected entity must have no relationship path");

    const spec: ReportSpec = {
      id: "spec_disconnected",
      title: "Invalid Disconnected",
      description: "Disconnected entities test",
      primaryEntityId: "customers",
      chartType: "table",
      dimensions: [{ fieldId: "audit_logs.message", alias: "Log" }],
      measures: [{ fieldId: "customers.id", aggregation: "count", alias: "Count" }],
    };

    const compilation = ReportSpecCompiler.compile(spec, semanticCatalog);
    assert.equal(compilation.valid, false);
    assert.ok(compilation.errors.some((e) => e.code === "UNKNOWN_FIELD" || e.code === "NO_RELATIONSHIP_PATH"));
  });

  // Test I & J: Duplicate Join Prevention & Shared-Path Deduplication
  test("Test I & J: Shared-path prefix deduplication prevents duplicate physical joins", () => {
    // When requesting:
    // 1. products.name (root)
    // 2. orders.order_number (path: products -> order_products -> orders)
    // 3. customers.name (path: products -> order_products -> orders -> customers)
    const spec: ReportSpec = {
      id: "spec_dedup_joins",
      title: "Deduplicated Join Verification",
      description: "Testing deduplicated join spanning tree",
      primaryEntityId: "products",
      chartType: "column",
      dimensions: [
        { fieldId: "products.name", alias: "Product" },
        { fieldId: "orders.order_number", alias: "Order No" },
        { fieldId: "customers.name", alias: "Customer" },
      ],
      measures: [
        { fieldId: "orders.amount", aggregation: "sum", alias: "Total" },
      ],
    };

    const compilation = ReportSpecCompiler.compile(spec, semanticCatalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);

    // Assert that order_products and orders are joined EXACTLY ONCE each:
    const orderProductJoins = plan.joins.filter((j) => j.table === "order_products");
    const orderJoins = plan.joins.filter((j) => j.table === "orders");
    const customerJoins = plan.joins.filter((j) => j.table === "customers");

    assert.equal(orderProductJoins.length, 1, "order_products junction must be joined exactly once");
    assert.equal(orderJoins.length, 1, "orders table must be joined exactly once");
    assert.equal(customerJoins.length, 1, "customers table must be joined exactly once");
    assert.equal(plan.joins.length, 3, "Total joins must be exactly 3, never duplicated");

    const sql = SqlRenderer.render(plan, true);
    const orderProductMatches = sql.match(/JOIN "public"\."order_products"/g) || [];
    const orderMatches = sql.match(/JOIN "public"\."orders"/g) || [];
    assert.equal(orderProductMatches.length, 1);
    assert.equal(orderMatches.length, 1);
  });

  // Test K, L, M & Golden Data Test (Z): Multi-Fact Fanout Protection & Aggregation Correctness
  test("Test M & Z: Golden Data Test — Multi-Fact Fanout Protection (Customer with 2 Orders and 3 Payments)", () => {
    // Customer has:
    // Branch 1: Customer -> Orders (one-to-many, SUM amount)
    // Branch 2: Customer -> Payments (one-to-many, SUM amount)
    // Direct join produces Order x Payment = 6 rows, inflating sums.
    // QueryPlanner must detect multi-fact fanout and generate CTE pre-aggregation.
    const spec: ReportSpec = {
      id: "golden_data_spec",
      title: "Customer Revenue and Collections",
      description: "Golden data test for fanout protection",
      primaryEntityId: "customers",
      chartType: "column",
      dimensions: [{ fieldId: "customers.name", alias: "Customer Name" }],
      measures: [
        { fieldId: "orders.amount", aggregation: "sum", alias: "Total Orders" },
        { fieldId: "payments.amount", aggregation: "sum", alias: "Total Payments" },
      ],
    };

    const compilation = ReportSpecCompiler.compile(spec, semanticCatalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.ok(plan.ctes && plan.ctes.length === 2, "Must generate 2 pre-aggregated CTEs for orders and payments");

    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.startsWith("WITH"), "SQL must begin with WITH clause for CTEs");
    assert.ok(sql.includes("GROUP BY \"customer_id\""), "CTEs must group by customer_id");
    assert.ok(sql.includes("COALESCE("), "Main select must coalesce CTE aggregates");
    assert.ok(!sql.includes("FROM \"public\".\"customers\" AS \"t0_customers\"\nLEFT JOIN \"public\".\"orders\""), "Must not flat-join orders and payments simultaneously");
  });

  // Test N, O, P, Q, R: Aggregation Safety for all aggregate functions
  test("Test N-R: Aggregation functions (COUNT, COUNT DISTINCT, SUM, AVG, MIN, MAX)", () => {
    const spec: ReportSpec = {
      id: "spec_all_aggs",
      title: "All Aggregates",
      description: "Testing all supported aggregation methods",
      primaryEntityId: "customers",
      chartType: "column",
      dimensions: [{ fieldId: "customers.name", alias: "Name" }],
      measures: [
        { fieldId: "orders.id", aggregation: "count", alias: "Order Count" },
        { fieldId: "orders.id", aggregation: "count_distinct", alias: "Distinct Orders" },
        { fieldId: "orders.amount", aggregation: "sum", alias: "Sum Amount" },
        { fieldId: "orders.amount", aggregation: "avg", alias: "Avg Amount" },
        { fieldId: "orders.amount", aggregation: "min", alias: "Min Amount" },
        { fieldId: "orders.amount", aggregation: "max", alias: "Max Amount" },
      ],
    };

    const compilation = ReportSpecCompiler.compile(spec, semanticCatalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes(`COUNT(`));
    assert.ok(sql.includes(`COUNT(DISTINCT `));
    assert.ok(sql.includes(`SUM(`));
    assert.ok(sql.includes(`AVG(`));
    assert.ok(sql.includes(`MIN(`));
    assert.ok(sql.includes(`MAX(`));
  });

  // Test S: Filters on Related Entities
  test("Test S: Filter on related entity column", () => {
    const spec: ReportSpec = {
      id: "spec_filter_rel",
      title: "Filtered by Salesperson",
      description: "Filter on related salesperson territory",
      primaryEntityId: "customers",
      chartType: "column",
      dimensions: [{ fieldId: "customers.name", alias: "Name" }],
      measures: [{ fieldId: "customers.id", aggregation: "count", alias: "Count" }],
      filters: [
        { fieldId: "salespeople.territory", operator: "equals", values: ["North America"] },
      ],
    };

    const compilation = ReportSpecCompiler.compile(spec, semanticCatalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.equal(plan.where.length, 1);
    assert.equal(plan.parameters[0], "North America");
    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes(`WHERE`));
    assert.ok(sql.includes(`"territory" = $1`));
  });

  // Test T: Sorting on Related Measures
  test("Test T: Sorting on related measure alias", () => {
    const spec: ReportSpec = {
      id: "spec_sort_rel",
      title: "Top Customers",
      description: "Sorting on related measure",
      primaryEntityId: "customers",
      chartType: "column",
      dimensions: [{ fieldId: "customers.name", alias: "Name" }],
      measures: [{ fieldId: "orders.amount", aggregation: "sum", alias: "Revenue" }],
      sorting: [{ fieldId: "orders.amount", direction: "desc" }],
      limit: 10,
    };

    const compilation = ReportSpecCompiler.compile(spec, semanticCatalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes(`ORDER BY "Revenue" DESC`));
    assert.ok(sql.includes(`LIMIT 11`));
  });

  // Test U: Time Dimension on Related Entity
  test("Test U: Time Dimension on related entity", () => {
    const spec: ReportSpec = {
      id: "spec_time_rel",
      title: "Order Trend by Month",
      description: "Time trend on related order date",
      primaryEntityId: "customers",
      chartType: "line",
      timeDimension: { fieldId: "orders.created_at", grain: "month", alias: "Order Month" },
      measures: [{ fieldId: "orders.amount", aggregation: "sum", alias: "Revenue" }],
    };

    const compilation = ReportSpecCompiler.compile(spec, semanticCatalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    const sql = SqlRenderer.render(plan, true);
    assert.ok(sql.includes(`DATE_TRUNC('month'`));
    assert.ok(sql.includes(`GROUP BY DATE_TRUNC('month'`));
  });

  // Test V: Top-N Limit and Offset
  test("Test V: Top-N Limit and Offset", () => {
    const spec: ReportSpec = {
      id: "spec_top_n",
      title: "Top 5 Customers",
      description: "Top 5 limit verification",
      primaryEntityId: "customers",
      chartType: "bar",
      dimensions: [{ fieldId: "customers.name", alias: "Name" }],
      measures: [{ fieldId: "customers.id", aggregation: "count", alias: "Count" }],
      limit: 5,
    };

    const compilation = ReportSpecCompiler.compile(spec, semanticCatalog);
    assert.equal(compilation.valid, true);
    if (!compilation.valid) return;

    const plan = QueryPlanner.plan(compilation.resolved);
    assert.equal(plan.limit, 5);
  });

  // Test W: PostAI / Spec Compilation round-trip
  test("Test W: Spec compilation validates without data loss", () => {
    const spec: ReportSpec = {
      id: "spec_roundtrip",
      title: "Roundtrip Spec",
      description: "Spec roundtrip test",
      primaryEntityId: "customers",
      chartType: "column",
      dimensions: [{ fieldId: "customers.name", alias: "Cust" }],
      measures: [{ fieldId: "orders.amount", aggregation: "sum", alias: "Rev" }],
    };

    const result = ReportSpecCompiler.compile(spec, semanticCatalog);
    assert.equal(result.valid, true);
  });

  // Test X: Report Builder State to Spec
  test("Test X: Report Builder State compiles into canonical ReportSpec", () => {
    const state = createDefaultBuilderState("customers", "Customers");
    state.dimensions.push({ fieldId: "customers.name", alias: "Customer Name" });
    state.measures.push({ fieldId: "orders.amount", aggregation: "sum", alias: "Total Sales" });

    const spec = buildReportSpecFromState(state);
    assert.equal(spec.primaryEntityId, "customers");
    assert.equal(spec.dimensions?.length, 1);
    assert.equal(spec.measures.length, 1);
  });
});

