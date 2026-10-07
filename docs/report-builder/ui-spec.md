# Postdata Report Builder — UI Specification

## 1. Overview
The Postdata Report Builder transforms the Google Sheets sidebar into a lightweight, professional BI-style authoring experience inspired by Looker Studio and Power BI, tailored for the Google Sheets sidebar (~320px–420px width).

## 2. Layout Structure

```
┌────────────────────────────────────────────────────────┐
│ [ ✨ AI Analyst ] [ 📊 Reports ] [ 🔌 Connection ]     │
├────────────────────────────────────────────────────────┤
│ 📊 REPORT BUILDER                     [💾 Save] [▶ Run]│
│ Report Title: [ Leads by Status and Month           ]  │
├────────────────────────────────────────────────────────┤
│ ▼ DATA SOURCE                                          │
│ Root Entity: [ Leads (lead)                         ▼] │
├────────────────────────────────────────────────────────┤
│ ▼ 1. DIMENSIONS & TIME                                 │
│ Categorical Dimension:                                 │
│   Field: [ Status (lead.lead_stage_name)            ▼] │
│   Alias: [ Lead Stage                                ] │
│ Temporal Dimension (Optional):                         │
│   Date Field: [ Created At (lead.created_at)        ▼] │
│   Time Grain: [ Month                               ▼] │
├────────────────────────────────────────────────────────┤
│ ▼ 2. MEASURES & METRICS                                │
│ Primary Metric:                                        │
│   Field: [ Lead ID (lead.id)                        ▼] │
│   Aggregation: [ Count                              ▼] │
│   Alias: [ Total Leads                               ] │
│ + Add Secondary Metric                                 │
├────────────────────────────────────────────────────────┤
│ ▼ 3. VISUAL CONFIGURATION                              │
│ Chart Type: [ 📊 Column Chart                       ▼] │
│   Options: Table | Bar | Column | Line | Pie | Donut   │
│   X-Axis: [ Status (lead.lead_stage_name)            ] │
│   Y-Axis: [ Total Leads (count)                      ] │
│   Sort By: [ Total Leads (count)                    ▼] │
│   Direction: [ Descending                           ▼] │
│   Row Limit: [ 100                                   ] │
├────────────────────────────────────────────────────────┤
│ ▼ 4. FILTERS                                           │
│ [ Stage Name  ] [ not_equals ] [ Junk ] [✕]            │
│ [ Created At  ] [ greater_than ] [ 2026-01-01 ] [✕]    │
│ [+ Add Filter]                                         │
├────────────────────────────────────────────────────────┤
│ 💡 ASK AI TO BUILD / MODIFY                            │
│ [ e.g. Group by owner and show only won deals        ] │
│ [ ✨ Ask AI ]                                          │
├────────────────────────────────────────────────────────┤
│ ACTIONS                                                │
│ [ 👁 Preview Sample ]     [ 📊 Create in Sheet ]       │
├────────────────────────────────────────────────────────┤
│ PREVIEW CANVAS                                         │
│ ┌────────────────────────────────────────────────────┐ │
│ │ Status       │ Month   │ Total Leads               │ │
│ ├──────────────┼─────────┼───────────────────────────┤ │
│ │ Qualified    │ 2026-09 │ 142                       │ │
│ │ Contacted    │ 2026-09 │ 98                        │ │
│ └────────────────────────────────────────────────────┘ │
│ [ 📈 Chart will be created in sheet next to table ]    │
└────────────────────────────────────────────────────────┘
```

## 3. Component Details

### A. Header & Persistence Bar
- **Report Title Input**: Editable text field defaulting to dynamic names like `"Report: <Entity> by <Dimension>"`.
- **Saved Reports Drawer / Select**: A dropdown allowing users to quickly switch between their saved reports or create a new blank report.
- **Save Button**: Saves the current builder state and `ReportSpec` to Cloud Run / Firestore.

### B. Entity & Semantic Field Browser
- Entity selection populates categorized fields:
  - **Dimensions**: Text, picklist, boolean, identifier. Includes related entity fields (e.g. `User -> Name`).
  - **Measures**: Number, currency fields (supports `sum`, `avg`, `min`, `max`, `count`, `count_distinct`), plus record count.
  - **Time Fields**: Date, datetime fields (supports `day`, `week`, `month`, `quarter`, `year`).

### C. Visual Slot Configuration
Adapts strictly to the selected `chartType`:
- **Table**: Multi-select of dimensions and measures.
- **Bar / Column**: Requires 1 Dimension (X) and 1+ Measures (Y).
- **Line**: Requires 1 Time Dimension (X), 1 Time Grain, and 1+ Measures (Y).
- **Pie / Donut**: Requires 1 Dimension (Slices) and 1 Measure (Values).

### D. Governed Filter Builder
- Dropdown of entity fields.
- Operator selector dynamically filtered by data type:
  - Numeric/Date: `equals`, `not_equals`, `greater_than`, `greater_than_or_equal`, `less_than`, `less_than_or_equal`, `between`.
  - Text/Picklist: `equals`, `not_equals`, `contains`, `starts_with`, `in`, `not_in`.
  - Any: `is_null`, `is_not_null`.
- Value input: Text input or comma-separated list for `in`/`not_in`. For `between`, displays two inputs (From and To).

### E. "Ask AI" Assistant Bar
- Compact input with a button inside the builder.
- Sends query to `/api/v1/ai/query`.
- Replaces or enhances builder state with the validated `ReportSpec` returned by Gemini.

### F. Preview & Create in Sheet
- **Preview Sample**: Calls `/api/v1/reports/preview` with the compiled `ReportSpec`. Renders sample table rows and summary (execution time, row count).
- **Create in Sheet**: Calls `createAiReportSheetFromSidebar(connectionId, reportSpec, customTitle)`. Writes headers, rows, freeze panes, and inserts the native spreadsheet chart (`BAR`, `COLUMN`, `LINE`, `PIE`, `DOUGHNUT`).
