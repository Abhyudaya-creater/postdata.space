import type { ReportDefinition } from "../../../../packages/shared/src/reporting.js";
import type { ReportTemplate } from "../../../../packages/shared/src/semantic.js";

export function templateToReportDefinition(
  template: ReportTemplate,
  options?: { limit?: number; offset?: number },
): ReportDefinition {
  return {
    id: `report_${template.id}`,
    name: template.name,
    version: "1.0.0",
    rootEntityId: template.primaryEntityId,
    selectedFields: template.fields.map((f) => ({
      fieldId: f.fieldId,
      alias: f.displayName,
      relationshipPathId: f.relationshipPathId,
    })),
    ...(options?.limit !== undefined ? { limit: options.limit } : {}),
    ...(options?.offset !== undefined ? { offset: options.offset } : {}),
  };
}
