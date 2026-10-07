# PostAI Dashboard Specification

## 1. Overview
PostAI supports composing multiple individual `ReportSpec` objects into multi-widget analytical dashboards represented as `DASHBOARD` artifacts.

## 2. Dashboard Structure

```typescript
export type PostAIDashboardSpec = {
  id: string;
  title: string;
  description?: string;
  connectionId: string;
  widgets: PostAIDashboardWidget[];
  createdAt: string;
  updatedAt: string;
};

export type PostAIDashboardWidget = {
  id: string;
  title: string;
  type: "chart" | "kpi" | "table";
  reportSpec: ReportSpec;
  gridPosition: {
    row: number;
    col: number;
    width: number;
    height: number;
  };
  refreshIntervalMinutes?: number;
};
```

## 3. Widget Types

1. **KPI Card (`type: "kpi"`)**: Single-measure summary with optional period-over-period comparison (e.g. Total Won Value: $1.2M, +14% vs last month).
2. **Chart (`type: "chart"`)**: Visual representations (`column`, `bar`, `line`, `pie`, `donut`) bounded by dimension and measure slots.
3. **Table (`type: "table"`)**: Multi-column breakdown showing detailed dimensional distributions.

## 4. Google Sheets Mapping
When rendered into Google Sheets:
- Each widget is assigned a dedicated cell region or its own tab.
- Native Google Sheets charts (`EmbeddedChartBuilder`) are generated dynamically based on widget coordinates.
- All widgets share a unified refresh schedule if configured.
