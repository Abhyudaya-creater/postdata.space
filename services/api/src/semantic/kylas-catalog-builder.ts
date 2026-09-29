import type { EntityInfo, SchemaCatalog } from "../../../../packages/shared/src/discovery.js";
import type {
  MappingConfidence,
  PicklistPair,
  ReportTemplate,
  SemanticCatalog,
  SemanticEntity,
  SemanticField,
  SemanticRelationshipPath,
  SemanticType,
} from "../../../../packages/shared/src/semantic.js";
import {
  AMBIGUOUS_COLUMN_RULES,
  KNOWN_CORE_FIELDS,
  KNOWN_KYLAS_ENTITIES,
} from "./kylas-definitions.js";

/**
 * Infers semantic data type for custom or unmapped fields.
 */
export function inferSemanticType(
  columnName: string,
  dataType: string,
  isPicklistName: boolean,
): SemanticType {
  if (isPicklistName) return "picklist";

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
    lowerType.includes("int")
  ) {
    if (lowerCol.endsWith("_id") || lowerCol === "id") return "identifier";
    if (/amount|price|revenue|budget|fee|cost|spend|salary|retainer|value/i.test(lowerCol)) {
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
 * Builds a Kylas CRM Semantic Catalog from a generic SchemaCatalog.
 */
export class KylasSemanticCatalogBuilder {
  static build(schemaCatalog: SchemaCatalog): SemanticCatalog {
    const entities: SemanticEntity[] = [];
    const entityByTableName = new Map<string, SemanticEntity>();

    // Locate all tables across schemas
    const allTables: EntityInfo[] = [];
    for (const schema of schemaCatalog.schemas) {
      for (const table of schema.tables) {
        allTables.push(table);
      }
    }

    // Step 1: Build semantic entities
    for (const table of allTables) {
      const knownDef = KNOWN_KYLAS_ENTITIES[table.name];
      const entityId = knownDef ? knownDef.id : table.name;
      const displayName = knownDef ? knownDef.displayName : table.label;
      const category = knownDef ? knownDef.category : "auxiliary";
      const confidence: MappingConfidence = knownDef ? "verified" : "inferred";
      const primaryKeyCol = table.primaryKey[0] ?? "id";

      // Detect picklist pairs (*_id and *_name)
      const columnNames = new Set<string>(table.fields.map((f) => f.column));
      const picklistPairByNameCol = new Map<string, PicklistPair>();
      const picklistPairByIdCol = new Map<string, PicklistPair>();

      for (const colName of columnNames) {
        if (colName.endsWith("_name")) {
          const base = colName.slice(0, -"_name".length);
          const idCol = `${base}_id`;
          if (columnNames.has(idCol)) {
            const pair: PicklistPair = { idColumn: idCol, nameColumn: colName };
            picklistPairByNameCol.set(colName, pair);
            picklistPairByIdCol.set(idCol, pair);
          }
        }
      }

      // Build semantic fields
      const knownFields = KNOWN_CORE_FIELDS[table.name] ?? {};
      const ambiguousRules = AMBIGUOUS_COLUMN_RULES[table.name] ?? {};

      const fields: SemanticField[] = table.fields.map((physField) => {
        const col = physField.column;
        const fieldId = `${entityId}.${col}`;

        // Check if explicitly ambiguous
        const ambiguityReason = ambiguousRules[col];
        if (ambiguityReason) {
          const isPicklist = picklistPairByNameCol.has(col);
          const semType = inferSemanticType(col, physField.dataType, isPicklist);
          const field: SemanticField = {
            id: fieldId,
            entityId,
            name: col,
            displayName: physField.label,
            physicalSource: {
              schema: table.schema,
              table: table.name,
              column: col,
            },
            dataType: physField.dataType,
            semanticType: semType,
            nullable: physField.nullable,
            sensitivity: physField.sensitivity,
            confidence: "ambiguous",
            ambiguityDetails: ambiguityReason,
            isCustom: false,
            isDefaultVisible: false,
          };
          if (isPicklist) {
            field.picklistPair = picklistPairByNameCol.get(col);
          }
          return field;
        }

        // Check if verified core field
        const coreRule = knownFields[col];
        if (coreRule) {
          const field: SemanticField = {
            id: fieldId,
            entityId,
            name: col,
            displayName: coreRule.displayName ?? physField.label,
            physicalSource: {
              schema: table.schema,
              table: table.name,
              column: col,
            },
            dataType: physField.dataType,
            semanticType: coreRule.semanticType,
            nullable: physField.nullable,
            sensitivity: physField.sensitivity,
            confidence: "verified",
            isCustom: false,
            isDefaultVisible: coreRule.isDefaultVisible ?? true,
          };

          const pair = picklistPairByNameCol.get(col) ?? picklistPairByIdCol.get(col);
          if (pair) field.picklistPair = pair;
          return field;
        }

        // Custom or unmapped physical field
        const isPicklistName = picklistPairByNameCol.has(col);
        const semType = inferSemanticType(col, physField.dataType, isPicklistName);
        const isCustomField = !knownDef || !col.endsWith("_by_id");

        const field: SemanticField = {
          id: fieldId,
          entityId,
          name: col,
          displayName: physField.label,
          physicalSource: {
            schema: table.schema,
            table: table.name,
            column: col,
          },
          dataType: physField.dataType,
          semanticType: semType,
          nullable: physField.nullable,
          sensitivity: physField.sensitivity,
          confidence: "inferred",
          isCustom: isCustomField,
          isDefaultVisible: isPicklistName || (!col.endsWith("_id") && physField.sensitivity === "none"),
        };

        const pair = picklistPairByNameCol.get(col) ?? picklistPairByIdCol.get(col);
        if (pair) field.picklistPair = pair;
        return field;
      });

      const semanticEntity: SemanticEntity = {
        id: entityId,
        displayName,
        category,
        physicalSource: {
          schema: table.schema,
          table: table.name,
        },
        primaryKeyFieldId: `${entityId}.${primaryKeyCol}`,
        confidence,
        fields,
        relationships: [],
      };

      if (knownDef) {
        semanticEntity.description = knownDef.description;
      }

      entities.push(semanticEntity);
      entityByTableName.set(table.name, semanticEntity);
    }

    // Step 2: Build verified and inferred relationship paths
    const availableTables = new Set(allTables.map((t) => t.name));

    for (const entity of entities) {
      const sourceTable = allTables.find((t) => t.name === entity.physicalSource.table);
      if (!sourceTable) continue;

      for (const rel of sourceTable.relationships) {
        const targetEntity = entityByTableName.get(rel.to.table);
        if (!targetEntity) continue;

        const fromCol = rel.from.columns[0];
        const toCol = rel.to.columns[0];
        if (!fromCol || !toCol) continue;

        let relDisplayName = targetEntity.displayName;
        if (fromCol.includes("owner")) relDisplayName = `${entity.displayName} Owner`;
        else if (fromCol.includes("stage")) relDisplayName = `${entity.displayName} Stage`;
        else if (fromCol.includes("pipeline")) relDisplayName = `${entity.displayName} Pipeline`;
        else if (fromCol.includes("company")) relDisplayName = `${entity.displayName} Company`;

        const relPath: SemanticRelationshipPath = {
          id: `${entity.id}->${targetEntity.id}`,
          fromEntityId: entity.id,
          toEntityId: targetEntity.id,
          displayName: relDisplayName,
          joinType: "left",
          cardinality: rel.cardinality,
          confidence: "verified",
          steps: [
            {
              fromTable: sourceTable.name,
              fromColumn: fromCol,
              toTable: rel.to.table,
              toColumn: toCol,
            },
          ],
        };

        entity.relationships.push(relPath);
      }
    }

    // Step 3: Multi-hop Conversion Paths
    const leadEntity = entityByTableName.get("leads");
    const dealEntity = entityByTableName.get("deals");
    if (leadEntity && dealEntity && availableTables.has("leads_deals_conversions")) {
      leadEntity.relationships.push({
        id: "lead->deal_via_conversion",
        fromEntityId: "lead",
        toEntityId: "deal",
        displayName: "Converted Deal (via Lead-to-Deal Conversion)",
        joinType: "left",
        cardinality: "one-to-one",
        confidence: "verified",
        steps: [
          {
            fromTable: "leads",
            fromColumn: "id",
            toTable: "leads_deals_conversions",
            toColumn: "lead_id",
          },
          {
            fromTable: "leads_deals_conversions",
            fromColumn: "deal_id",
            toTable: "deals",
            toColumn: "id",
          },
        ],
      });
    }

    // Step 4: Multi-hop Activity Junctions
    if (leadEntity && availableTables.has("call_logs") && availableTables.has("call_logs_leads")) {
      leadEntity.relationships.push({
        id: "lead->call_logs",
        fromEntityId: "lead",
        toEntityId: "call_log",
        displayName: "Call Logs",
        joinType: "left",
        cardinality: "one-to-many",
        confidence: "verified",
        steps: [
          { fromTable: "leads", fromColumn: "id", toTable: "call_logs_leads", toColumn: "lead_id" },
          { fromTable: "call_logs_leads", fromColumn: "call_log_id", toTable: "call_logs", toColumn: "id" },
        ],
      });
    }

    if (leadEntity && availableTables.has("tasks") && availableTables.has("tasks_leads")) {
      leadEntity.relationships.push({
        id: "lead->tasks",
        fromEntityId: "lead",
        toEntityId: "task",
        displayName: "Tasks",
        joinType: "left",
        cardinality: "one-to-many",
        confidence: "verified",
        steps: [
          { fromTable: "leads", fromColumn: "id", toTable: "tasks_leads", toColumn: "lead_id" },
          { fromTable: "tasks_leads", fromColumn: "task_id", toTable: "tasks", toColumn: "id" },
        ],
      });
    }

    // Step 5: Report Acceptance Template (Amura 17-column report)
    const templates: ReportTemplate[] = [];

    if (leadEntity) {
      templates.push({
        id: "template_amura_17_leads",
        name: "Amura Leads Performance Report",
        description: "Verified 17-column standard marketing performance report template.",
        primaryEntityId: "lead",
        fields: [
          { fieldId: "lead.id", displayName: "Lead ID", entityId: "lead" },
          { fieldId: "lead.created_at", displayName: "Created At", entityId: "lead" },
          { fieldId: "lead.first_name", displayName: "First Name", entityId: "lead" },
          { fieldId: "lead.last_name", displayName: "Last Name", entityId: "lead" },
          { fieldId: "lead.phone_numbers", displayName: "Phone Numbers", entityId: "lead" },
          { fieldId: "lead.emails", displayName: "Emails", entityId: "lead" },
          { fieldId: "lead.city", displayName: "City", entityId: "lead" },
          { fieldId: "lead.state", displayName: "State", entityId: "lead" },
          { fieldId: "lead.source_name", displayName: "Lead Source", entityId: "lead" },
          { fieldId: "lead.medium_name", displayName: "Lead Medium", entityId: "lead" },
          { fieldId: "lead.campaign_name", displayName: "Campaign Name", entityId: "lead" },
          { fieldId: "lead.sub_source", displayName: "Sub Source", entityId: "lead" },
          {
            fieldId: "user.first_name",
            displayName: "Owner First Name",
            entityId: "user",
            relationshipPathId: "lead->user",
          },
          {
            fieldId: "user.last_name",
            displayName: "Owner Last Name",
            entityId: "user",
            relationshipPathId: "lead->user",
          },
          {
            fieldId: "pipeline.name",
            displayName: "Pipeline Name",
            entityId: "pipeline",
            relationshipPathId: "lead->pipeline",
          },
          {
            fieldId: "pipeline_stage.name",
            displayName: "Pipeline Stage Name",
            entityId: "pipeline_stage",
            relationshipPathId: "lead->pipeline_stage",
          },
          {
            fieldId: "deal.name",
            displayName: "Converted Deal Name",
            entityId: "deal",
            relationshipPathId: "lead->deal_via_conversion",
          },
        ],
      });
    }

    return {
      catalogVersion: "1.0.0",
      generatedAt: new Date().toISOString(),
      database: schemaCatalog.database,
      sourceConnector: "postgresql",
      adapter: "kylas-crm",
      entities: entities.sort((a, b) => a.id.localeCompare(b.id)),
      templates,
    };
  }
}
