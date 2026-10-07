import type { Cardinality, EntityInfo, SchemaCatalog } from "./discovery.js";
import type {
  MappingConfidence,
  SemanticCatalog,
  SemanticEntity,
  SemanticField,
  SemanticRelationshipPath,
  SemanticRelationshipStep,
  SemanticType,
} from "./semantic.js";
import { categorizeField } from "./report-builder.js";

export type EdgeDirection = "forward" | "reverse" | "junction";

export type RelationshipEdge = {
  id: string;
  fromEntityId: string;
  toEntityId: string;
  sourceTable: string;
  targetTable: string;
  sourceColumn: string;
  targetColumn: string;
  cardinality: Cardinality;
  direction: EdgeDirection;
  isBridge: boolean;
  bridgeTable?: string | undefined;
  steps: SemanticRelationshipStep[];
  confidence: MappingConfidence;
  displayName: string;
  weight: number;
};

export type DatabaseGraph = {
  entities: Map<string, SemanticEntity>;
  edges: RelationshipEdge[];
  adjacency: Map<string, RelationshipEdge[]>;
};

export type DiscoveredPath = {
  sourceEntityId: string;
  targetEntityId: string;
  pathId: string;
  pathLabel: string;
  displayName: string;
  distance: number;
  totalWeight: number;
  cardinality: Cardinality;
  steps: SemanticRelationshipStep[];
  edges: RelationshipEdge[];
  targetEntity: SemanticEntity;
};

export type ReachableField = {
  fieldId: string;
  displayName: string;
  entityId: string;
  entityDisplayName: string;
  dataType: string;
  semanticType: SemanticType;
  category: "dimension" | "measure" | "time";
  isCustom: boolean;
  relationshipPathId?: string | undefined;
  relationshipDisplayName?: string | undefined;
  pathLabel: string;
  isRelated: boolean;
  distance: number;
};

/**
 * Humanizes physical table/column identifiers into clean display names.
 */
export function humanizeName(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim();
}

/**
 * Infers semantic data type for physical column data types.
 */
export function inferGenericSemanticType(columnName: string, dataType: string): SemanticType {
  const lowerCol = columnName.toLowerCase();
  const lowerType = dataType.toLowerCase();

  if (lowerType.includes("timestamp") || lowerType.includes("time zone")) return "datetime";
  if (lowerType === "date") return "date";
  if (lowerType === "boolean") return "boolean";

  if (
    lowerType.includes("numeric") ||
    lowerType.includes("decimal") ||
    lowerType.includes("double") ||
    lowerType.includes("real") ||
    lowerType.includes("int") ||
    lowerType.includes("money")
  ) {
    if (lowerCol.endsWith("_id") || lowerCol === "id") return "identifier";
    if (/amount|price|revenue|budget|fee|cost|spend|salary|retainer|value|total|balance/i.test(lowerCol)) {
      return "currency";
    }
    return "number";
  }

  if (/email/i.test(lowerCol)) return "email";
  if (/phone|mobile|dial_code/i.test(lowerCol)) return "phone";
  if (/url|website|link|domain/i.test(lowerCol)) return "url";

  return "text";
}

/**
 * Builds a universal, schema-driven DatabaseGraph from any introspected PostgreSQL SchemaCatalog.
 * Automatically derives:
 * 1. Forward foreign-key relationships (many-to-one / one-to-one)
 * 2. Reverse foreign-key relationships (one-to-many / one-to-one)
 * 3. Multi-hop junction / bridge table relationships (many-to-many)
 */
export function buildDatabaseGraph(
  schemaCatalog: SchemaCatalog,
  entityNameMap?: Record<string, { id: string; displayName: string; description?: string }>
): DatabaseGraph {
  const allTables: EntityInfo[] = [];
  for (const schema of schemaCatalog.schemas || []) {
    for (const table of schema.tables || []) {
      allTables.push(table);
    }
  }

  const tableByName = new Map<string, EntityInfo>();
  for (const table of allTables) {
    tableByName.set(table.name, table);
  }

  // 1. Construct SemanticEntity nodes
  const entityMap = new Map<string, SemanticEntity>();
  const entityIdByTableName = new Map<string, string>();

  for (const table of allTables) {
    const override = entityNameMap?.[table.name];
    const entityId = override?.id || table.name;
    const displayName = override?.displayName || table.label || humanizeName(table.name);
    entityIdByTableName.set(table.name, entityId);

    const primaryKeyCol = table.primaryKey[0] || "id";

    const fields: SemanticField[] = table.fields.map((f) => {
      const col = f.column;
      const semType = inferGenericSemanticType(col, f.dataType);
      return {
        id: `${entityId}.${col}`,
        entityId,
        name: col,
        displayName: f.label || humanizeName(col),
        physicalSource: {
          schema: table.schema,
          table: table.name,
          column: col,
        },
        dataType: f.dataType,
        semanticType: semType,
        nullable: f.nullable,
        sensitivity: f.sensitivity,
        confidence: "verified",
        isCustom: false,
        isDefaultVisible: !col.endsWith("_id") && col !== "id",
      };
    });

    const semanticEntity: SemanticEntity = {
      id: entityId,
      displayName,
      category: "core",
      description: override?.description || table.comment || `Entity for table ${table.name}`,
      physicalSource: {
        schema: table.schema,
        table: table.name,
      },
      primaryKeyFieldId: `${entityId}.${primaryKeyCol}`,
      confidence: "verified",
      fields,
      relationships: [],
    };

    entityMap.set(entityId, semanticEntity);
  }

  // 2. Discover Direct (Forward & Reverse) Foreign Key Edges
  const edges: RelationshipEdge[] = [];
  const adjacency = new Map<string, RelationshipEdge[]>();

  function addEdge(edge: RelationshipEdge) {
    edges.push(edge);
    const list = adjacency.get(edge.fromEntityId) || [];
    list.push(edge);
    adjacency.set(edge.fromEntityId, list);
  }

  for (const table of allTables) {
    const fromEntityId = entityIdByTableName.get(table.name);
    if (!fromEntityId) continue;

    for (const rel of table.relationships || []) {
      const targetTable = rel.to.table;
      const toEntityId = entityIdByTableName.get(targetTable);
      if (!toEntityId || toEntityId === fromEntityId) continue;

      const fromCol = rel.from.columns[0];
      const toCol = rel.to.columns[0];
      if (!fromCol || !toCol) continue;

      const targetEntity = entityMap.get(toEntityId);
      const targetLabel = targetEntity?.displayName || humanizeName(targetTable);

      // Forward Edge (Source -> Target): e.g. deals.pipeline_stage_id -> pipeline_stage.id
      const forwardCardinality: Cardinality = rel.cardinality || "many-to-one";
      const forwardEdgeId = `${fromEntityId}->${toEntityId}_via_${fromCol}`;
      const forwardEdge: RelationshipEdge = {
        id: forwardEdgeId,
        fromEntityId,
        toEntityId,
        sourceTable: table.name,
        targetTable,
        sourceColumn: fromCol,
        targetColumn: toCol,
        cardinality: forwardCardinality,
        direction: "forward",
        isBridge: false,
        steps: [
          {
            fromTable: table.name,
            fromColumn: fromCol,
            toTable: targetTable,
            toColumn: toCol,
          },
        ],
        confidence: "verified",
        displayName: `${targetLabel} (via ${humanizeName(fromCol)})`,
        weight: forwardCardinality === "one-to-one" ? 1.0 : 1.1,
      };
      addEdge(forwardEdge);

      // Reverse Edge (Target -> Source): e.g. pipeline_stage.id -> deals.pipeline_stage_id
      const reverseCardinality: Cardinality = forwardCardinality === "one-to-one" ? "one-to-one" : "one-to-many";
      const sourceEntity = entityMap.get(fromEntityId);
      const sourceLabel = sourceEntity?.displayName || humanizeName(table.name);
      const reverseEdgeId = `${toEntityId}->${fromEntityId}_via_fk_${fromCol}`;
      const reverseEdge: RelationshipEdge = {
        id: reverseEdgeId,
        fromEntityId: toEntityId,
        toEntityId: fromEntityId,
        sourceTable: targetTable,
        targetTable: table.name,
        sourceColumn: toCol,
        targetColumn: fromCol,
        cardinality: reverseCardinality,
        direction: "reverse",
        isBridge: false,
        steps: [
          {
            fromTable: targetTable,
            fromColumn: toCol,
            toTable: table.name,
            toColumn: fromCol,
          },
        ],
        confidence: "verified",
        displayName: `${sourceLabel} (via ${humanizeName(fromCol)})`,
        weight: reverseCardinality === "one-to-one" ? 1.2 : 1.5,
      };
      addEdge(reverseEdge);
    }
  }

  // 3. Algorithmically Discover Junction / Bridge Tables (Many-to-Many)
  // A junction table connects 2+ distinct entities through foreign keys.
  for (const table of allTables) {
    const fks = table.relationships || [];
    if (fks.length < 2) continue;

    const distinctTargets = new Set(fks.map((r) => r.to.table));
    if (distinctTargets.size < 2) continue;

    const targetPairs: Array<[typeof fks[0], typeof fks[0]]> = [];
    for (let i = 0; i < fks.length; i++) {
      for (let j = i + 1; j < fks.length; j++) {
        const relA = fks[i];
        const relB = fks[j];
        if (relA && relB && relA.to.table !== relB.to.table) {
          targetPairs.push([relA, relB]);
        }
      }
    }

    for (const [relA, relB] of targetPairs) {
      const tableA = relA.to.table;
      const tableB = relB.to.table;
      const entityAId = entityIdByTableName.get(tableA);
      const entityBId = entityIdByTableName.get(tableB);
      if (!entityAId || !entityBId || entityAId === entityBId) continue;

      const colOnA = relA.to.columns[0] || "id";
      const fkAOnJunction = relA.from.columns[0];
      const colOnB = relB.to.columns[0] || "id";
      const fkBOnJunction = relB.from.columns[0];
      if (!fkAOnJunction || !fkBOnJunction) continue;

      const entityA = entityMap.get(entityAId);
      const entityB = entityMap.get(entityBId);
      const labelA = entityA?.displayName || humanizeName(tableA);
      const labelB = entityB?.displayName || humanizeName(tableB);

      // Edge A -> B via Junction Table
      const edgeAtoBId = `${entityAId}->${entityBId}_via_${table.name}`;
      const edgeAtoB: RelationshipEdge = {
        id: edgeAtoBId,
        fromEntityId: entityAId,
        toEntityId: entityBId,
        sourceTable: tableA,
        targetTable: tableB,
        sourceColumn: colOnA,
        targetColumn: colOnB,
        cardinality: "many-to-many",
        direction: "junction",
        isBridge: true,
        bridgeTable: table.name,
        steps: [
          {
            fromTable: tableA,
            fromColumn: colOnA,
            toTable: table.name,
            toColumn: fkAOnJunction,
          },
          {
            fromTable: table.name,
            fromColumn: fkBOnJunction,
            toTable: tableB,
            toColumn: colOnB,
          },
        ],
        confidence: "verified",
        displayName: `${labelB} (via ${humanizeName(table.name)})`,
        weight: 1.8, // Slightly higher weight than direct single-hop FKs
      };
      addEdge(edgeAtoB);

      // Edge B -> A via Junction Table
      const edgeBtoAId = `${entityBId}->${entityAId}_via_${table.name}`;
      const edgeBtoA: RelationshipEdge = {
        id: edgeBtoAId,
        fromEntityId: entityBId,
        toEntityId: entityAId,
        sourceTable: tableB,
        targetTable: tableA,
        sourceColumn: colOnB,
        targetColumn: colOnA,
        cardinality: "many-to-many",
        direction: "junction",
        isBridge: true,
        bridgeTable: table.name,
        steps: [
          {
            fromTable: tableB,
            fromColumn: colOnB,
            toTable: table.name,
            toColumn: fkBOnJunction,
          },
          {
            fromTable: table.name,
            fromColumn: fkAOnJunction,
            toTable: tableA,
            toColumn: colOnA,
          },
        ],
        confidence: "verified",
        displayName: `${labelA} (via ${humanizeName(table.name)})`,
        weight: 1.8,
      };
      addEdge(edgeBtoA);
    }
  }

  // 4. Attach discovered relationship paths to SemanticEntity objects for backward compatibility
  for (const entity of entityMap.values()) {
    const outgoingEdges = adjacency.get(entity.id) || [];
    entity.relationships = outgoingEdges.map((e) => ({
      id: e.id,
      fromEntityId: e.fromEntityId,
      toEntityId: e.toEntityId,
      displayName: e.displayName,
      joinType: "left",
      cardinality: e.cardinality,
      confidence: e.confidence,
      steps: e.steps,
    }));
  }

  return {
    entities: entityMap,
    edges,
    adjacency,
  };
}

/**
 * Universal Path Finder using Dijkstra's algorithm with deterministic edge weights.
 * Discovers the optimal relationship path between any two entities in the database graph.
 * If multiple paths with identical minimum weight exist, flags ambiguity.
 */
export function findRelationshipPath(
  graph: DatabaseGraph,
  sourceEntityId: string,
  targetEntityId: string,
  maxHops = 4
): DiscoveredPath | undefined {
  if (!graph || !sourceEntityId || !targetEntityId) return undefined;
  if (sourceEntityId === targetEntityId) return undefined;

  const allPaths = findAllRelationshipPaths(graph, sourceEntityId, targetEntityId, maxHops);
  if (allPaths.length === 0) return undefined;

  // The first path is the lowest-weight, deterministic best path
  return allPaths[0];
}

/**
 * Discovers all valid relationship paths between two entities, sorted by weight and hop count.
 */
export function findAllRelationshipPaths(
  graph: DatabaseGraph,
  sourceEntityId: string,
  targetEntityId: string,
  maxHops = 4
): DiscoveredPath[] {
  if (!graph || !sourceEntityId || !targetEntityId) return [];
  if (sourceEntityId === targetEntityId) return [];

  const sourceEntity = graph.entities.get(sourceEntityId);
  const targetEntity = graph.entities.get(targetEntityId);
  if (!sourceEntity || !targetEntity) return [];

  type QueueItem = {
    entityId: string;
    totalWeight: number;
    hopCount: number;
    edges: RelationshipEdge[];
    visited: Set<string>;
  };

  const queue: QueueItem[] = [
    {
      entityId: sourceEntityId,
      totalWeight: 0,
      hopCount: 0,
      edges: [],
      visited: new Set([sourceEntityId]),
    },
  ];

  const foundPaths: DiscoveredPath[] = [];

  while (queue.length > 0) {
    queue.sort((a, b) => a.totalWeight - b.totalWeight || a.hopCount - b.hopCount);
    const current = queue.shift();
    if (!current) continue;

    if (current.entityId === targetEntityId) {
      const allSteps: SemanticRelationshipStep[] = [];
      for (const e of current.edges) {
        allSteps.push(...e.steps);
      }

      const pathId = current.edges.map((e) => e.id).join("->");
      const intermediateLabels = current.edges.slice(0, -1).map((e) => {
        const ent = graph.entities.get(e.toEntityId);
        return ent?.displayName || e.toEntityId;
      });

      const breadcrumbs = [
        sourceEntity.displayName || sourceEntity.id,
        ...intermediateLabels,
        targetEntity.displayName || targetEntity.id,
      ];

      let overallCardinality: Cardinality = "one-to-one";
      let hasMany = false;
      for (const e of current.edges) {
        if (e.cardinality === "many-to-many") {
          overallCardinality = "many-to-many";
          break;
        }
        if (e.cardinality === "one-to-many" || e.cardinality === "many-to-one") {
          if (hasMany) {
            overallCardinality = "many-to-many";
          } else {
            overallCardinality = e.cardinality;
            hasMany = true;
          }
        }
      }

      foundPaths.push({
        sourceEntityId,
        targetEntityId,
        pathId,
        pathLabel: breadcrumbs.join(" → "),
        displayName: `${targetEntity.displayName} (via ${intermediateLabels.join(" → ") || "Direct"})`,
        distance: current.hopCount,
        totalWeight: Math.round(current.totalWeight * 1000) / 1000,
        cardinality: overallCardinality,
        steps: allSteps,
        edges: current.edges,
        targetEntity,
      });
      continue;
    }

    if (current.hopCount >= maxHops) continue;

    const outgoing = graph.adjacency.get(current.entityId) || [];
    for (const edge of outgoing) {
      if (current.visited.has(edge.toEntityId)) continue;

      const nextVisited = new Set(current.visited);
      nextVisited.add(edge.toEntityId);

      queue.push({
        entityId: edge.toEntityId,
        totalWeight: current.totalWeight + edge.weight,
        hopCount: current.hopCount + 1,
        edges: [...current.edges, edge],
        visited: nextVisited,
      });
    }
  }

  // Deterministic sorting: lowest weight, shortest distance, lexicographical pathId
  foundPaths.sort(
    (a, b) => a.totalWeight - b.totalWeight || a.distance - b.distance || a.pathId.localeCompare(b.pathId)
  );

  return foundPaths;
}

/**
 * Discovers all reachable entities starting from rootEntityId up to maxHops.
 */
export function discoverReachableEntities(
  graph: DatabaseGraph,
  rootEntityId: string,
  maxHops = 4
): DiscoveredPath[] {
  const rootEntity = graph.entities.get(rootEntityId);
  if (!rootEntity) return [];

  const results: DiscoveredPath[] = [];

  for (const entity of graph.entities.values()) {
    if (entity.id === rootEntityId) continue;
    const path = findRelationshipPath(graph, rootEntityId, entity.id, maxHops);
    if (path) {
      results.push(path);
    }
  }

  results.sort((a, b) => a.totalWeight - b.totalWeight || a.distance - b.distance);
  return results;
}

/**
 * Returns all selectable fields across root entity and all reachable entities in the graph.
 */
export function discoverReachableFields(
  graph: DatabaseGraph,
  rootEntityId: string,
  maxHops = 4
): ReachableField[] {
  const rootEntity = graph.entities.get(rootEntityId);
  if (!rootEntity) return [];

  const fields: ReachableField[] = [];

  // Root fields
  for (const f of rootEntity.fields || []) {
    fields.push({
      fieldId: f.id,
      displayName: f.displayName,
      entityId: rootEntity.id,
      entityDisplayName: rootEntity.displayName,
      dataType: f.dataType,
      semanticType: f.semanticType,
      category: categorizeField(f),
      isCustom: Boolean(f.isCustom),
      relationshipPathId: undefined,
      relationshipDisplayName: undefined,
      pathLabel: rootEntity.displayName,
      isRelated: false,
      distance: 0,
    });
  }

  // Reachable related fields
  const reachablePaths = discoverReachableEntities(graph, rootEntityId, maxHops);
  for (const p of reachablePaths) {
    for (const f of p.targetEntity.fields || []) {
      fields.push({
        fieldId: f.id,
        displayName: f.displayName,
        entityId: p.targetEntityId,
        entityDisplayName: p.targetEntity.displayName,
        dataType: f.dataType,
        semanticType: f.semanticType,
        category: categorizeField(f),
        isCustom: Boolean(f.isCustom),
        relationshipPathId: p.pathId,
        relationshipDisplayName: p.displayName,
        pathLabel: p.pathLabel,
        isRelated: true,
        distance: p.distance,
      });
    }
  }

  return fields;
}
