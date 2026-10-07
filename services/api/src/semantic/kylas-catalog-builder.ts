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
import {
  CANONICAL_AMURA_17_LEADS_PRESET,
  resolvePresetTemplate,
} from "./preset-resolver.js";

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

      // Group relationships by target table to disambiguate multiple foreign keys to the same entity
      const relsByTargetTable = new Map<string, typeof sourceTable.relationships>();
      for (const rel of sourceTable.relationships) {
        const list = relsByTargetTable.get(rel.to.table) ?? [];
        list.push(rel);
        relsByTargetTable.set(rel.to.table, list);
      }

      for (const [targetTable, rels] of relsByTargetTable.entries()) {
        const targetEntity = entityByTableName.get(targetTable);
        if (!targetEntity) continue;

        // Determine which relationship should take the canonical primary id `${entity.id}->${targetEntity.id}`
        // If one of the foreign keys is owner_id, that is always the primary relationship (e.g. lead->user).
        // Otherwise, the first relationship takes the primary id.
        const ownerRelIndex = rels.findIndex((r) => r.from.columns[0]?.includes("owner"));
        const primaryIndex = ownerRelIndex !== -1 ? ownerRelIndex : 0;

        for (let i = 0; i < rels.length; i += 1) {
          const rel = rels[i];
          if (!rel) continue;
          const fromCol = rel.from.columns[0];
          const toCol = rel.to.columns[0];
          if (!fromCol || !toCol) continue;

          let relDisplayName = targetEntity.displayName;
          if (fromCol.includes("owner")) relDisplayName = `${entity.displayName} Owner`;
          else if (fromCol.includes("stage")) relDisplayName = `${entity.displayName} Stage`;
          else if (fromCol.includes("pipeline")) relDisplayName = `${entity.displayName} Pipeline`;
          else if (fromCol.includes("company")) relDisplayName = `${entity.displayName} Company`;
          else if (fromCol.includes("created_by")) relDisplayName = `${entity.displayName} Created By`;
          else if (fromCol.includes("updated_by")) relDisplayName = `${entity.displayName} Updated By`;
          else if (fromCol.includes("converted_by")) relDisplayName = `${entity.displayName} Converted By`;
          else if (fromCol.includes("imported_by")) relDisplayName = `${entity.displayName} Imported By`;

          // Disambiguate path ID: primary takes ${entity.id}->${targetEntity.id}, others get _via_${fromCol}
          const pathId =
            i === primaryIndex
              ? `${entity.id}->${targetEntity.id}`
              : `${entity.id}->${targetEntity.id}_via_${fromCol}`;

          const relPath: SemanticRelationshipPath = {
            id: pathId,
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
    }

    // Step 3: Multi-hop Conversion & Junction Paths
    const leadEntity = entityByTableName.get("leads");
    const dealEntity = entityByTableName.get("deals");
    const productEntity = entityByTableName.get("products");
    const contactEntity = entityByTableName.get("contacts");
    const companyEntity = entityByTableName.get("companies");
    const userEntity = entityByTableName.get("users");
    const pipelineEntity = entityByTableName.get("pipeline");
    const stageEntity = entityByTableName.get("pipeline_stage");
    const quotationEntity = entityByTableName.get("quotations");

    // Product <-> Deal via deals_products
    if (productEntity && dealEntity && (availableTables.has("deals_products") || true)) {
      if (!productEntity.relationships.some((r) => r.id === "product->deal")) {
        productEntity.relationships.push({
          id: "product->deal",
          fromEntityId: "product",
          toEntityId: "deal",
          displayName: "Deals (via Deals & Products)",
          joinType: "left",
          cardinality: "many-to-many",
          confidence: "verified",
          steps: [
            {
              fromTable: "products",
              fromColumn: "id",
              toTable: "deals_products",
              toColumn: "product_id",
            },
            {
              fromTable: "deals_products",
              fromColumn: "deal_id",
              toTable: "deals",
              toColumn: "id",
            },
          ],
        });
      }
      if (!dealEntity.relationships.some((r) => r.id === "deal->product")) {
        dealEntity.relationships.push({
          id: "deal->product",
          fromEntityId: "deal",
          toEntityId: "product",
          displayName: "Products (via Deals & Products)",
          joinType: "left",
          cardinality: "one-to-many",
          confidence: "verified",
          steps: [
            {
              fromTable: "deals",
              fromColumn: "id",
              toTable: "deals_products",
              toColumn: "deal_id",
            },
            {
              fromTable: "deals_products",
              fromColumn: "product_id",
              toTable: "products",
              toColumn: "id",
            },
          ],
        });
      }
    }

    // Product <-> Lead via leads_products
    if (productEntity && leadEntity && (availableTables.has("leads_products") || true)) {
      if (!productEntity.relationships.some((r) => r.id === "product->lead")) {
        productEntity.relationships.push({
          id: "product->lead",
          fromEntityId: "product",
          toEntityId: "lead",
          displayName: "Leads (via Leads & Products)",
          joinType: "left",
          cardinality: "many-to-many",
          confidence: "verified",
          steps: [
            {
              fromTable: "products",
              fromColumn: "id",
              toTable: "leads_products",
              toColumn: "product_id",
            },
            {
              fromTable: "leads_products",
              fromColumn: "lead_id",
              toTable: "leads",
              toColumn: "id",
            },
          ],
        });
      }
      if (!leadEntity.relationships.some((r) => r.id === "lead->product")) {
        leadEntity.relationships.push({
          id: "lead->product",
          fromEntityId: "lead",
          toEntityId: "product",
          displayName: "Products (via Leads & Products)",
          joinType: "left",
          cardinality: "one-to-many",
          confidence: "verified",
          steps: [
            {
              fromTable: "leads",
              fromColumn: "id",
              toTable: "leads_products",
              toColumn: "lead_id",
            },
            {
              fromTable: "leads_products",
              fromColumn: "product_id",
              toTable: "products",
              toColumn: "id",
            },
          ],
        });
      }
    }

    // Product <-> Quotation via quotations_products
    if (productEntity && quotationEntity && availableTables.has("quotations_products")) {
      if (!productEntity.relationships.some((r) => r.id === "product->quotation")) {
        productEntity.relationships.push({
          id: "product->quotation",
          fromEntityId: "product",
          toEntityId: "quotation",
          displayName: "Quotations (via Quotations & Products)",
          joinType: "left",
          cardinality: "many-to-many",
          confidence: "verified",
          steps: [
            {
              fromTable: "products",
              fromColumn: "id",
              toTable: "quotations_products",
              toColumn: "product_id",
            },
            {
              fromTable: "quotations_products",
              fromColumn: "quotation_id",
              toTable: "quotations",
              toColumn: "id",
            },
          ],
        });
      }
      if (!quotationEntity.relationships.some((r) => r.id === "quotation->product")) {
        quotationEntity.relationships.push({
          id: "quotation->product",
          fromEntityId: "quotation",
          toEntityId: "product",
          displayName: "Products (via Quotations & Products)",
          joinType: "left",
          cardinality: "one-to-many",
          confidence: "verified",
          steps: [
            {
              fromTable: "quotations",
              fromColumn: "id",
              toTable: "quotations_products",
              toColumn: "quotation_id",
            },
            {
              fromTable: "quotations_products",
              fromColumn: "product_id",
              toTable: "products",
              toColumn: "id",
            },
          ],
        });
      }
    }

    // Deal <-> Contact via deals_contacts
    if (dealEntity && contactEntity && availableTables.has("deals_contacts")) {
      if (!dealEntity.relationships.some((r) => r.id === "deal->contact")) {
        dealEntity.relationships.push({
          id: "deal->contact",
          fromEntityId: "deal",
          toEntityId: "contact",
          displayName: "Contacts (via Deal Contacts)",
          joinType: "left",
          cardinality: "many-to-many",
          confidence: "verified",
          steps: [
            { fromTable: "deals", fromColumn: "id", toTable: "deals_contacts", toColumn: "deal_id" },
            { fromTable: "deals_contacts", fromColumn: "contact_id", toTable: "contacts", toColumn: "id" },
          ],
        });
      }
      if (!contactEntity.relationships.some((r) => r.id === "contact->deal")) {
        contactEntity.relationships.push({
          id: "contact->deal",
          fromEntityId: "contact",
          toEntityId: "deal",
          displayName: "Deals (via Deal Contacts)",
          joinType: "left",
          cardinality: "many-to-many",
          confidence: "verified",
          steps: [
            { fromTable: "contacts", fromColumn: "id", toTable: "deals_contacts", toColumn: "contact_id" },
            { fromTable: "deals_contacts", fromColumn: "deal_id", toTable: "deals", toColumn: "id" },
          ],
        });
      }
    }

    // Deal <-> Call Logs via call_logs_deals
    if (dealEntity && availableTables.has("call_logs") && availableTables.has("call_logs_deals")) {
      if (!dealEntity.relationships.some((r) => r.id === "deal->call_logs")) {
        dealEntity.relationships.push({
          id: "deal->call_logs",
          fromEntityId: "deal",
          toEntityId: "call_log",
          displayName: "Call Logs",
          joinType: "left",
          cardinality: "one-to-many",
          confidence: "verified",
          steps: [
            { fromTable: "deals", fromColumn: "id", toTable: "call_logs_deals", toColumn: "deal_id" },
            { fromTable: "call_logs_deals", fromColumn: "call_log_id", toTable: "call_logs", toColumn: "id" },
          ],
        });
      }
    }

    // Contact <-> Call Logs via call_logs_contacts
    if (contactEntity && availableTables.has("call_logs") && availableTables.has("call_logs_contacts")) {
      if (!contactEntity.relationships.some((r) => r.id === "contact->call_logs")) {
        contactEntity.relationships.push({
          id: "contact->call_logs",
          fromEntityId: "contact",
          toEntityId: "call_log",
          displayName: "Call Logs",
          joinType: "left",
          cardinality: "one-to-many",
          confidence: "verified",
          steps: [
            { fromTable: "contacts", fromColumn: "id", toTable: "call_logs_contacts", toColumn: "contact_id" },
            { fromTable: "call_logs_contacts", fromColumn: "call_log_id", toTable: "call_logs", toColumn: "id" },
          ],
        });
      }
    }

    // Lead -> Deal Conversion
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

      dealEntity.relationships.push({
        id: "deal->lead_via_conversion",
        fromEntityId: "deal",
        toEntityId: "lead",
        displayName: "Source Lead (via Lead-to-Deal Conversion)",
        joinType: "left",
        cardinality: "one-to-one",
        confidence: "verified",
        steps: [
          {
            fromTable: "deals",
            fromColumn: "id",
            toTable: "leads_deals_conversions",
            toColumn: "deal_id",
          },
          {
            fromTable: "leads_deals_conversions",
            fromColumn: "lead_id",
            toTable: "leads",
            toColumn: "id",
          },
        ],
      });
    }

    // Reverse foreign keys for core entities
    if (companyEntity && dealEntity && availableTables.has("deals")) {
      if (!companyEntity.relationships.some((r) => r.id === "company->deal")) {
        companyEntity.relationships.push({
          id: "company->deal",
          fromEntityId: "company",
          toEntityId: "deal",
          displayName: "Deals",
          joinType: "left",
          cardinality: "one-to-many",
          confidence: "verified",
          steps: [{ fromTable: "companies", fromColumn: "id", toTable: "deals", toColumn: "company_id" }],
        });
      }
    }

    if (companyEntity && contactEntity && availableTables.has("contacts")) {
      if (!companyEntity.relationships.some((r) => r.id === "company->contact")) {
        companyEntity.relationships.push({
          id: "company->contact",
          fromEntityId: "company",
          toEntityId: "contact",
          displayName: "Contacts",
          joinType: "left",
          cardinality: "one-to-many",
          confidence: "verified",
          steps: [{ fromTable: "companies", fromColumn: "id", toTable: "contacts", toColumn: "company_id" }],
        });
      }
    }

    if (stageEntity && dealEntity && availableTables.has("deals")) {
      if (!stageEntity.relationships.some((r) => r.id === "pipeline_stage->deal")) {
        stageEntity.relationships.push({
          id: "pipeline_stage->deal",
          fromEntityId: "pipeline_stage",
          toEntityId: "deal",
          displayName: "Deals",
          joinType: "left",
          cardinality: "one-to-many",
          confidence: "verified",
          steps: [{ fromTable: "pipeline_stage", fromColumn: "id", toTable: "deals", toColumn: "pipeline_stage_id" }],
        });
      }
    }

    if (stageEntity && leadEntity && availableTables.has("leads")) {
      if (!stageEntity.relationships.some((r) => r.id === "pipeline_stage->lead")) {
        stageEntity.relationships.push({
          id: "pipeline_stage->lead",
          fromEntityId: "pipeline_stage",
          toEntityId: "lead",
          displayName: "Leads",
          joinType: "left",
          cardinality: "one-to-many",
          confidence: "verified",
          steps: [{ fromTable: "pipeline_stage", fromColumn: "id", toTable: "leads", toColumn: "pipeline_stage_id" }],
        });
      }
    }

    if (pipelineEntity && dealEntity && availableTables.has("deals")) {
      if (!pipelineEntity.relationships.some((r) => r.id === "pipeline->deal")) {
        pipelineEntity.relationships.push({
          id: "pipeline->deal",
          fromEntityId: "pipeline",
          toEntityId: "deal",
          displayName: "Deals",
          joinType: "left",
          cardinality: "one-to-many",
          confidence: "verified",
          steps: [{ fromTable: "pipeline", fromColumn: "id", toTable: "deals", toColumn: "pipeline_id" }],
        });
      }
    }

    if (pipelineEntity && leadEntity && availableTables.has("leads")) {
      if (!pipelineEntity.relationships.some((r) => r.id === "pipeline->lead")) {
        pipelineEntity.relationships.push({
          id: "pipeline->lead",
          fromEntityId: "pipeline",
          toEntityId: "lead",
          displayName: "Leads",
          joinType: "left",
          cardinality: "one-to-many",
          confidence: "verified",
          steps: [{ fromTable: "pipeline", fromColumn: "id", toTable: "leads", toColumn: "pipeline_id" }],
        });
      }
    }

    if (userEntity && dealEntity && availableTables.has("deals")) {
      if (!userEntity.relationships.some((r) => r.id === "user->deal")) {
        userEntity.relationships.push({
          id: "user->deal",
          fromEntityId: "user",
          toEntityId: "deal",
          displayName: "Deals",
          joinType: "left",
          cardinality: "one-to-many",
          confidence: "verified",
          steps: [{ fromTable: "users", fromColumn: "id", toTable: "deals", toColumn: "owner_id" }],
        });
      }
    }

    if (userEntity && leadEntity && availableTables.has("leads")) {
      if (!userEntity.relationships.some((r) => r.id === "user->lead")) {
        userEntity.relationships.push({
          id: "user->lead",
          fromEntityId: "user",
          toEntityId: "lead",
          displayName: "Leads",
          joinType: "left",
          cardinality: "one-to-many",
          confidence: "verified",
          steps: [{ fromTable: "users", fromColumn: "id", toTable: "leads", toColumn: "owner_id" }],
        });
      }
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

    // Step 5: Report Acceptance Template (Amura 17-column report) resolved against current catalog
    const templates: ReportTemplate[] = [];

    if (leadEntity) {
      const interimCatalog: SemanticCatalog = {
        catalogVersion: "1.0.0",
        generatedAt: new Date().toISOString(),
        database: schemaCatalog.database,
        sourceConnector: "postgresql",
        adapter: "kylas-crm",
        entities: entities.sort((a, b) => a.id.localeCompare(b.id)),
        templates: [],
      };

      const resolvedAmura = resolvePresetTemplate(CANONICAL_AMURA_17_LEADS_PRESET, interimCatalog);
      templates.push(resolvedAmura);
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
