import type { EntityCategory, SemanticType } from "../../../../packages/shared/src/semantic.js";

export type KnownEntityDefinition = {
  id: string;
  tableName: string;
  displayName: string;
  description: string;
  category: EntityCategory;
  primaryKeyColumn: string;
};

export const KNOWN_KYLAS_ENTITIES: Record<string, KnownEntityDefinition> = {
  leads: {
    id: "lead",
    tableName: "leads",
    displayName: "Lead",
    description: "Kylas CRM Leads representing potential customers and sales prospects.",
    category: "core",
    primaryKeyColumn: "id",
  },
  deals: {
    id: "deal",
    tableName: "deals",
    displayName: "Deal",
    description: "Kylas CRM Deals representing qualified sales opportunities and revenue pipelines.",
    category: "core",
    primaryKeyColumn: "id",
  },
  contacts: {
    id: "contact",
    tableName: "contacts",
    displayName: "Contact",
    description: "Individual business contacts and people associated with companies and deals.",
    category: "core",
    primaryKeyColumn: "id",
  },
  companies: {
    id: "company",
    tableName: "companies",
    displayName: "Company",
    description: "Accounts and business organizations tracked in the CRM.",
    category: "core",
    primaryKeyColumn: "id",
  },
  users: {
    id: "user",
    tableName: "users",
    displayName: "User / Owner",
    description: "Kylas CRM system users, sales representatives, and record owners.",
    category: "core",
    primaryKeyColumn: "id",
  },
  pipeline: {
    id: "pipeline",
    tableName: "pipeline",
    displayName: "Pipeline",
    description: "Sales pipelines configured for Leads or Deals.",
    category: "pipeline",
    primaryKeyColumn: "id",
  },
  pipeline_stage: {
    id: "pipeline_stage",
    tableName: "pipeline_stage",
    displayName: "Pipeline Stage",
    description: "Individual steps and progression milestones within a sales pipeline.",
    category: "pipeline",
    primaryKeyColumn: "id",
  },
  products: {
    id: "product",
    tableName: "products",
    displayName: "Product",
    description: "Catalog of products and services offered.",
    category: "auxiliary",
    primaryKeyColumn: "id",
  },
  quotations: {
    id: "quotation",
    tableName: "quotations",
    displayName: "Quotation",
    description: "Proposals and price quotes issued to customers.",
    category: "auxiliary",
    primaryKeyColumn: "id",
  },
  call_logs: {
    id: "call_log",
    tableName: "call_logs",
    displayName: "Call Log",
    description: "Telephony records and outbound/inbound phone calls.",
    category: "activity",
    primaryKeyColumn: "id",
  },
  meetings: {
    id: "meeting",
    tableName: "meetings",
    displayName: "Meeting",
    description: "Calendar appointments, demonstrations, and client meetings.",
    category: "activity",
    primaryKeyColumn: "id",
  },
  tasks: {
    id: "task",
    tableName: "tasks",
    displayName: "Task",
    description: "Follow-up tasks, to-dos, and assignments for sales reps.",
    category: "activity",
    primaryKeyColumn: "id",
  },
  leads_deals_conversions: {
    id: "lead_deal_conversion",
    tableName: "leads_deals_conversions",
    displayName: "Lead-to-Deal Conversion",
    description: "Audit links connecting converted leads to their resulting deals.",
    category: "conversion",
    primaryKeyColumn: "id",
  },
  leads_contacts_conversions: {
    id: "lead_contact_conversion",
    tableName: "leads_contacts_conversions",
    displayName: "Lead-to-Contact Conversion",
    description: "Audit links connecting converted leads to their resulting contacts.",
    category: "conversion",
    primaryKeyColumn: "id",
  },
  leads_companies_conversions: {
    id: "lead_company_conversion",
    tableName: "leads_companies_conversions",
    displayName: "Lead-to-Company Conversion",
    description: "Audit links connecting converted leads to their resulting companies.",
    category: "conversion",
    primaryKeyColumn: "id",
  },
};

export type KnownFieldRule = {
  displayName?: string;
  semanticType: SemanticType;
  isDefaultVisible?: boolean;
};

export const KNOWN_CORE_FIELDS: Record<string, Record<string, KnownFieldRule>> = {
  leads: {
    id: { displayName: "Lead ID", semanticType: "identifier", isDefaultVisible: true },
    first_name: { displayName: "First Name", semanticType: "text", isDefaultVisible: true },
    last_name: { displayName: "Last Name", semanticType: "text", isDefaultVisible: true },
    phone_numbers: { displayName: "Phone Numbers", semanticType: "phone", isDefaultVisible: true },
    emails: { displayName: "Emails", semanticType: "email", isDefaultVisible: true },
    city: { displayName: "City", semanticType: "text", isDefaultVisible: true },
    state: { displayName: "State", semanticType: "text", isDefaultVisible: true },
    zipcode: { displayName: "Zipcode", semanticType: "text", isDefaultVisible: false },
    created_at: { displayName: "Created At", semanticType: "datetime", isDefaultVisible: true },
    updated_at: { displayName: "Updated At", semanticType: "datetime", isDefaultVisible: false },
    budget: { displayName: "Budget", semanticType: "currency", isDefaultVisible: true },
    do_not_disturb: { displayName: "Do Not Disturb", semanticType: "boolean", isDefaultVisible: false },
    owner_id: { displayName: "Owner ID", semanticType: "identifier", isDefaultVisible: false },
    pipeline_id: { displayName: "Pipeline ID", semanticType: "identifier", isDefaultVisible: false },
    pipeline_stage_id: { displayName: "Pipeline Stage ID", semanticType: "identifier", isDefaultVisible: false },
    source_name: { displayName: "Lead Source", semanticType: "picklist", isDefaultVisible: true },
    medium_name: { displayName: "Lead Medium", semanticType: "picklist", isDefaultVisible: true },
    campaign_name: { displayName: "Campaign Name", semanticType: "picklist", isDefaultVisible: true },
    sub_source: { displayName: "Sub Source", semanticType: "text", isDefaultVisible: true },
    utm_source: { displayName: "UTM Source", semanticType: "text", isDefaultVisible: true },
    utm_medium: { displayName: "UTM Medium", semanticType: "text", isDefaultVisible: true },
    utm_campaign: { displayName: "UTM Campaign", semanticType: "text", isDefaultVisible: true },
    utm_content: { displayName: "UTM Content", semanticType: "text", isDefaultVisible: false },
    utm_term: { displayName: "UTM Term", semanticType: "text", isDefaultVisible: false },
    converted_at: { displayName: "Converted At", semanticType: "datetime", isDefaultVisible: true },
  },
  deals: {
    id: { displayName: "Deal ID", semanticType: "identifier", isDefaultVisible: true },
    name: { displayName: "Deal Name", semanticType: "text", isDefaultVisible: true },
    estimated_value: { displayName: "Estimated Value", semanticType: "currency", isDefaultVisible: true },
    actual_value: { displayName: "Actual Value", semanticType: "currency", isDefaultVisible: true },
    estimated_closure_date: { displayName: "Estimated Closure Date", semanticType: "date", isDefaultVisible: true },
    actual_closure_date: { displayName: "Actual Closure Date", semanticType: "datetime", isDefaultVisible: true },
    created_at: { displayName: "Created At", semanticType: "datetime", isDefaultVisible: true },
    owner_id: { displayName: "Owner ID", semanticType: "identifier", isDefaultVisible: false },
    pipeline_id: { displayName: "Pipeline ID", semanticType: "identifier", isDefaultVisible: false },
    pipeline_stage_id: { displayName: "Pipeline Stage ID", semanticType: "identifier", isDefaultVisible: false },
    company_id: { displayName: "Company ID", semanticType: "identifier", isDefaultVisible: false },
    source_name: { displayName: "Deal Source", semanticType: "picklist", isDefaultVisible: true },
    campaign_name: { displayName: "Campaign Name", semanticType: "picklist", isDefaultVisible: true },
  },
  contacts: {
    id: { displayName: "Contact ID", semanticType: "identifier", isDefaultVisible: true },
    first_name: { displayName: "First Name", semanticType: "text", isDefaultVisible: true },
    last_name: { displayName: "Last Name", semanticType: "text", isDefaultVisible: true },
    phone_numbers: { displayName: "Phone Numbers", semanticType: "phone", isDefaultVisible: true },
    emails: { displayName: "Emails", semanticType: "email", isDefaultVisible: true },
    city: { displayName: "City", semanticType: "text", isDefaultVisible: true },
    state: { displayName: "State", semanticType: "text", isDefaultVisible: true },
    created_at: { displayName: "Created At", semanticType: "datetime", isDefaultVisible: true },
    owner_id: { displayName: "Owner ID", semanticType: "identifier", isDefaultVisible: false },
    company_id: { displayName: "Company ID", semanticType: "identifier", isDefaultVisible: false },
  },
  companies: {
    id: { displayName: "Company ID", semanticType: "identifier", isDefaultVisible: true },
    name: { displayName: "Company Name", semanticType: "text", isDefaultVisible: true },
    annual_revenue: { displayName: "Annual Revenue", semanticType: "currency", isDefaultVisible: true },
    phone_numbers: { displayName: "Phone Numbers", semanticType: "phone", isDefaultVisible: true },
    emails: { displayName: "Emails", semanticType: "email", isDefaultVisible: true },
    website: { displayName: "Website", semanticType: "url", isDefaultVisible: true },
    city: { displayName: "City", semanticType: "text", isDefaultVisible: true },
    state: { displayName: "State", semanticType: "text", isDefaultVisible: true },
    created_at: { displayName: "Created At", semanticType: "datetime", isDefaultVisible: true },
    owner_id: { displayName: "Owner ID", semanticType: "identifier", isDefaultVisible: false },
  },
  users: {
    id: { displayName: "User ID", semanticType: "identifier", isDefaultVisible: true },
    first_name: { displayName: "First Name", semanticType: "text", isDefaultVisible: true },
    last_name: { displayName: "Last Name", semanticType: "text", isDefaultVisible: true },
    email: { displayName: "Email", semanticType: "email", isDefaultVisible: true },
    active: { displayName: "Active", semanticType: "boolean", isDefaultVisible: true },
    department: { displayName: "Department", semanticType: "text", isDefaultVisible: true },
  },
  pipeline: {
    id: { displayName: "Pipeline ID", semanticType: "identifier", isDefaultVisible: true },
    name: { displayName: "Pipeline Name", semanticType: "text", isDefaultVisible: true },
    entity_type: { displayName: "Pipeline Entity Type", semanticType: "text", isDefaultVisible: true },
  },
  pipeline_stage: {
    id: { displayName: "Stage ID", semanticType: "identifier", isDefaultVisible: true },
    name: { displayName: "Stage Name", semanticType: "text", isDefaultVisible: true },
    pipeline_id: { displayName: "Pipeline ID", semanticType: "identifier", isDefaultVisible: false },
  },
  products: {
    id: { displayName: "Product ID", semanticType: "identifier", isDefaultVisible: true },
    name: { displayName: "Product Name", semanticType: "text", isDefaultVisible: true },
    code: { displayName: "Product Code", semanticType: "text", isDefaultVisible: true },
    price: { displayName: "Product Price", semanticType: "currency", isDefaultVisible: true },
    deal_id: { displayName: "Deal ID", semanticType: "identifier", isDefaultVisible: false },
    created_at: { displayName: "Created At", semanticType: "datetime", isDefaultVisible: true },
  },
};

export const AMBIGUOUS_COLUMN_RULES: Record<string, Record<string, string>> = {
  leads: {
    created_at_timestamp:
      "Physical column created_at_timestamp exists alongside created_at; created_at is the active ISO-8601 UTC timestamp.",
    lead_owner_name:
      "Denormalized physical column on leads table; overlaps with the verified relationship leads.owner_id -> users.id.",
    lead_owner_email:
      "Denormalized physical column on leads table; overlaps with the verified relationship leads.owner_id -> users.id.",
    lead_owner_id:
      "Denormalized column on leads table; overlaps with leads.owner_id.",
    pipeline_name:
      "Denormalized physical column on leads table; overlaps with verified relationship leads.pipeline_id -> pipeline.id.",
    pipeline_stage_name:
      "Denormalized physical column on leads table; overlaps with verified relationship leads.pipeline_stage_id -> pipeline_stage.id.",
  },
  deals: {
    pipeline_name:
      "Denormalized physical column on deals table; overlaps with verified relationship deals.pipeline_id -> pipeline.id.",
    pipeline_stage_name:
      "Denormalized physical column on deals table; overlaps with verified relationship deals.pipeline_stage_id -> pipeline_stage.id.",
  },
};
