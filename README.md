# Dynatrace Sankey v2

A Dynatrace AppEngine app that visualizes real-user navigation flows with a
Sankey chart.

## Sankey chart

Open **Sankey Chart** in the app navigation to inspect the 10 most common
complete customer journeys from RUM `user.events`. The frontend selector starts
empty, and the journey query waits until you select a frontend. Choose **All
Frontends** explicitly to analyze them together. Search the frontend dropdown
to find an application by name. Changing the frontend or timeframe recalculates
the journeys. Journeys use recorded page paths, view
names, and UI interaction names, ordered by `start_time`. Click interactions
(`interaction.type == "click"`) are excluded by default; enable **Include click
interactions** in the quick filters to include them alongside the other steps.
The default path cap is 8 steps, and consecutive duplicates are preserved
unless **Collapse consecutive duplicate steps** is enabled.

Each event is converted to at most one named step: navigation or page-summary
events use `page.url.path`; view-summary events use `view.name`; other user
interactions use the first available value from `ui_element.custom_name`,
`ui_element.resolved_name`, `ui_element.name`, or `interaction.name`. Events
without a step name or `start_time` are discarded, and the remaining steps are
ordered by `start_time`.

Frontend options are fetched directly from `dt.entity.application`. The RUM
`user.events` journey query remains disabled until you select a frontend, then
filters events to that application (or includes all applications if you
explicitly select **All frontends**).
The frontend list is re-queried whenever the timeframe changes.

The chart filter bar also accepts an optional exact `dt.rum.session.id`.
Leaving it blank includes all sessions for the selected frontend; entering an
ID narrows the journey query to that session.

The page places quick filters to the left of the Sankey. Query limits can be
edited in the sidebar: read data (GB), records, and result size (MB). Defaults
are 500 GB, 1,000 records, and 1 MB. The record limit must be a whole number;
all limits must be positive. Invalid values pause both queries until corrected.
The result-size limit is a soft cap enforced by the query API. Sampling is off
by default; enabling the switch reveals a sampling-rate selector with 1 in 10,
100, 1,000, 10,000, or 100,000 options. The selected rate sets
`defaultSamplingRatio` on both DQL requests immediately. Sampling can affect
the representativeness of the journey counts.

## DQL queries

The frontend selector is populated by this entity query; it does not scan RUM
events:

```dql
fetch dt.entity.application
| filter isNotNull(id) and isNotNull(entity.name)
| fields frontend_id = id, frontend = entity.name
| sort frontend
```

After a frontend is selected, the app executes this journey query. The selected
frontend filter is inserted after `fieldsAdd` and before the step filters. It
is omitted when **All frontends** is selected.

```dql
fetch user.events
| filter isNotNull(dt.rum.application.entity)
| filter isNotNull(dt.rum.session.id)
| fieldsAdd frontend_id = dt.rum.application.entity,
    frontend = entityName(dt.rum.application.entity, type:"dt.entity.application"),
    step_type_field = if(
        characteristics.has_navigation == true or characteristics.has_page_summary == true,
        "navigation.type",
        else: if(characteristics.has_view_summary == true,
            null,
            else: if(characteristics.has_user_interaction == true,
                "interaction.type",
                else: null))),
    step_type = if(
        characteristics.has_navigation == true or characteristics.has_page_summary == true,
        navigation.type,
        else: if(characteristics.has_view_summary == true,
            null,
            else: if(characteristics.has_user_interaction == true,
                interaction.type,
                else: null))),
    step_name = if(
        characteristics.has_navigation == true or characteristics.has_page_summary == true,
        page.url.path,
        else: if(characteristics.has_view_summary == true,
            view.name,
            else: if(characteristics.has_user_interaction == true and coalesce(interaction.type, "") != "click",
                coalesce(ui_element.custom_name, ui_element.resolved_name, ui_element.name, interaction.name),
                else: null)))
| filter isNotNull(step_name)
| filter isNotNull(start_time)
| sort frontend_id, dt.rum.session.id, start_time
| summarize
    steps = collectArray(record(start_time, step_name, step_type_field, step_type), maxLength: 131072),
    total_steps = count(),
    by: {frontend_id, frontend, session_id = dt.rum.session.id}
```

The optional filters are:

```dql
| filter frontend_id == "<selected frontend ID>"
| filter dt.rum.session.id == "<entered session ID>"
```

Each filter line is included only when its respective value is selected or
entered. The selected timeframe is passed through the `useDql` timeframe options
for both queries rather than written as a `from:` clause. When **Include click
interactions** is enabled, the query includes all user interactions; otherwise,
the step extraction excludes events where `interaction.type` is `"click"`.
When a session ID is entered, the query also collects `user_action.instance_id`;
the Sankey edge tooltip shows the ID associated with each destination event.
The journey query returns one row per session; the client orders collected
steps by timestamp, groups identical paths, and selects the top 10 journeys.
DQL's `maxResultRecords` is set by the editable record limit (1,000 by default).

The ranked list shows the dominant path and the session totals for the top 10.
The Sankey chart aggregates only those journeys, preserves loops with
position-specific node IDs, and shows transition counts and source continuation
shares in tooltips. Edge tooltips show `navigation.type` or `interaction.type`
from the destination event when that value is available; if journeys with the
same labeled path have different event types, all observed types are listed.

Journey ranking is calculated client-side. For each returned session, the
collected events are sorted by `start_time`; the consecutive-duplicate setting
is applied, then the path is capped by the maximum-step setting. Sessions with
identical ordered step names are grouped and counted once each. The app ranks
those distinct paths by session count and displays the ten most frequent;
ties are ordered deterministically by the serialized path. Query record limits
and sampling can affect the sessions available to rank.

The query collects each step with its `start_time`; the client sorts those
records because DQL `collectArray` does not guarantee element order. Identical
journey sequences are grouped client-side rather than relying on a DQL
array-to-key conversion. The query returns at most the configured number of
session records; the page warns when that cap is reached. DQL also caps one
session's collected steps at 131,072. High-cardinality paths and very long
sessions can therefore increase query and client memory use.

The project currently installs `@dynatrace/strato-components`, not
`@dynatrace/strato-components-preview`. Its Sankey chart is exposed as the
internal-only `_SankeyChart` export, so that API may change between Strato
releases.

The app's declared access scopes are in
[app.config.json](./sankey-v-2/app.config.json). The RUM page uses
`storage:user.events:read` and application metadata scopes; approve updated app
permissions when deploying or installing the app.