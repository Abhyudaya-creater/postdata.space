---
name: postdata-architecture
description: Designs and reviews Postdata architecture, module boundaries, data flows, APIs, connector abstractions and implementation plans.
---
# Postdata Architecture
Keep boundaries separate: Sheets UI, API/auth, connector layer, SQL safety, report execution, scheduler, persistence, observability.
Use connector interfaces such as testConnection(), getSchema(), executeReadQuery().
Before non-trivial changes inspect existing boundaries, define failure modes/tests, and document architecture changes.
Prefer the smallest coherent vertical slice over speculative infrastructure.