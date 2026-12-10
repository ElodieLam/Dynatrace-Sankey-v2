# Product Analytics

A Dynatrace AppEngine app that analyzes real-user product journeys with a
Sankey chart.

## Sankey chart

Open **Product Analytics** in the app navigation to inspect the 10 most common
complete customer journeys from RUM `user.sessions` and `user.events`. The
frontend selector starts empty; select a frontend before loading journeys unless
you enter a Session ID. Choose **All Frontends** explicitly to analyze them
together. Search the frontend dropdown to find an application by name. Changing
the frontend or timeframe recalculates journeys automatically. Journeys use
recorded page paths and view names, plus user actions and interactions when enabled, and are
ordered by `start_time`. Wide Sankey charts can be scrolled horizontally to
view all step columns. Navigation and page/view summary events are always
included; user actions and user interactions are excluded by default. Enable
**Include user actions** and/or **Include user interactions** at the top of the
left sidebar to include them. By default, user-action steps use
`user_action.name`; enable **Use URL path for user actions** to use `url.path`
instead. In the default mode, when `user_action.name` is null, the step uses
**Click on** followed by `ui_element.name`. User-interaction steps use
`ui_element.name`; clicks are prefixed with **Click on**.
The left facet sidebar filters by Experience Score Band, Has Errors, and session
Duration. Drag the divider beside it to resize the panel. Duration defaults to
a range of `0s` through `1000h`; supported units
are `ns`, `ms`, `s`, `m`, `h`, `d`, and `w`. The minimum cannot exceed the
maximum; invalid ranges pause the next session query. Multiple selections
within a facet group are combined with OR; active groups and the duration range
are combined with AND. Changes to query filters, **Maximum steps**, and
**Top paths** are staged until **Apply** appears and is clicked, or you press
**Ctrl+Enter**. Frontend and timeframe changes apply immediately without the
button. The default path cap is 8 steps; set **Maximum steps** below the
sidebar toggles. Consecutive duplicates are preserved unless **Collapse
consecutive duplicate steps** is enabled.

Each event is converted to at most one named step: navigation or page-summary
events use `page.url.path`; view-summary events use `view.name`; user-action
events use `user_action.name` when **Include user actions** is enabled, or
`url.path` when **Use URL path for user actions** is enabled. User-interaction
events use `ui_element.name` when **Include user interactions** is enabled. If
`user_action.name` is null in the default mode, the step uses **Click on**
followed by `ui_element.name`. Events without a step name or `start_time` are
discarded, and the remaining steps are ordered by `start_time`.

Frontend options are fetched from Smartscape `FRONTEND` nodes. After a
frontend is selected, one DQL query fetches matching `user.sessions` first,
then joins `user.events` by session ID. Without a Session ID, the selected
frontend is filtered through `dt.smartscape.frontend` and active sidebar filters
are applied. **All frontends** includes sessions from every application. The
frontend list is re-queried whenever the timeframe changes. Journey queries
run automatically when the frontend or timeframe changes; other query-filter
changes are staged until **Apply** is clicked. This applies the Session ID,
sidebar facets, user-action inclusion and naming settings, sampling, and query
limits.
Changes to the maximum-step and duplicate-collapse display options are reflected
immediately without fetching data. While requests are running, **Stop fetching**
cancels active frontend and customer-journey queries.

The chart filter bar also accepts an optional exact `dt.rum.session.id`.
Leaving it blank includes sessions for the selected frontend. Entering an ID
queries that session directly while still respecting the selected frontend and
timeframe. It bypasses the sidebar facet filters and sampling. With no frontend
selected, the session ID can match any frontend.

The timeframe selector is at the top right of the page. The **Query limits**
accordion above the Sankey contains the query limits, including
`scanLimitGBytes` (GB), read data (GB), records, and result size (MB). Defaults
are 100 GB for `scanLimitGBytes`, 500 GB for **Read data limit**, 1,000 records,
and 1 MB result size. The record limit must be a whole number; all limits must
be positive. Invalid values pause the query until corrected.
`scanLimitGBytes` is emitted in each DQL `fetch`; **Read data limit** remains
the request-level default scan cap.
The result-size limit is a soft cap enforced by the query API. Sampling defaults
to **1 in 10**; the switch in **Query limits** can disable it, and the sampling
rate selector offers 1 in 10, 100, 1,000, or 10,000. The selected rate is applied to the
`user.sessions` fetch inside the query; the `user.events` fetch remains
unsampled so selected sessions retain their available events. Sampling can
affect which sessions are selected.
After each successful query, the browser console logs returned record count,
Grail scanned-record and scanned-byte counts, and the UTF-8 size of the
serialized result records (excluding response metadata).

## DQL queries

The frontend selector is populated by Smartscape `FRONTEND` nodes:

```dql
smartscapeNodes FRONTEND
| fields frontend_id = id, frontend = name
| sort frontend
```

After a frontend is selected, a single query fetches sessions first, then joins
their journey events. The frontend and active sidebar filters are applied to
`user.sessions` before deduplication and the session limit. Selected Experience
Score Bands are ORed together; selected Has Errors options are ORed together;
the active groups and any specified duration range are ANDed. The duration
range is omitted by default; enter both bounds to enable it. The example uses a
1-in-10 session sampling ratio and a 1,000-session selection limit, with
**Include user actions** and **Include user interactions** enabled. When either
option is disabled, its corresponding filter term is omitted:

```dql
fetch user.sessions, scanLimitGBytes: 100, samplingRatio: 10
| filter isNotNull(dt.smartscape.frontend) and isNotNull(dt.rum.session.id)
| filter dt.smartscape.frontend == array(toSmartscapeId("<selected frontend ID>"))
| fields session_id = dt.rum.session.id
| dedup session_id
| sort session_id
| limit 1000
| join [
    fetch user.events, scanLimitGBytes: 100, samplingRatio: 1
    | filter isNotNull(dt.rum.application.entity)
    | filter isNotNull(dt.rum.session.id)
    | filter characteristics.has_navigation == true or characteristics.has_page_summary == true or characteristics.has_view_summary == true or characteristics.has_user_action == true or characteristics.has_user_interaction == true
    | fieldsAdd frontend_id = dt.rum.application.entity,
    frontend = entityName(dt.rum.application.entity, type:"dt.entity.application"),
    step_type_field = if(
        characteristics.has_navigation == true or characteristics.has_page_summary == true,
        "navigation.type",
        else: if(characteristics.has_view_summary == true,
            null,
            else: if(characteristics.has_user_interaction == true,
                "interaction.name",
                else: null))),
    step_type = if(
        characteristics.has_navigation == true or characteristics.has_page_summary == true,
        navigation.type,
        else: if(characteristics.has_view_summary == true,
            null,
            else: if(characteristics.has_user_interaction == true,
                interaction.name,
                else: null))),
    step_name = if(
        characteristics.has_navigation == true or characteristics.has_page_summary == true,
        page.url.path,
        else: if(characteristics.has_view_summary == true,
            view.name,
            else: if(characteristics.has_user_action,
                if(isNull(user_action.name),
                    concat("Click on ", ui_element.name),
                    else: user_action.name),
                else: if(characteristics.has_user_interaction == true,
                    ui_element.name,
                    else: null))))
    | filter isNotNull(step_name)
    | filter isNotNull(start_time)
    | sort frontend_id, dt.rum.session.id, start_time
    | summarize
        steps = collectArray(record(start_time, step_name, step_type_field, step_type), maxLength: 131072),
        total_steps = count(),
        by: {frontend_id, frontend, session_id = dt.rum.session.id}
], on: {left[session_id] == right[session_id]},
    executionOrder: leftFirst
| fields
    frontend_id = right.frontend_id,
    frontend = right.frontend,
    session_id = right.session_id,
    steps = right.steps,
    total_steps = right.total_steps
```

Omit the frontend filter when **All frontends** is selected. When a session ID
is entered, apply it alongside the selected frontend filter, omit sidebar
filters, and use `samplingRatio: 1`; the selected timeframe still applies. The
query also collects `user_action.instance_id` for that session, and the Sankey
edge tooltip shows IDs associated with source events.

The selected timeframe is passed through the `useDql` timeframe options rather
than written as a `from:` clause. The configured read and result-size limits
apply to this query; the editable record limit caps the session selection and
the final response. When **Include user actions** is enabled, the query also
includes events with `characteristics.has_user_action` and/or
`characteristics.has_user_interaction`, depending on the selected options.
User-action steps use `user_action.name` by default, falling back to **Click on**
plus `ui_element.name` when it is null; user-interaction steps use
`ui_element.name`. **Use URL path for user actions** substitutes `url.path` for
the user-action name. Navigation and page/view summary steps remain included
either way.
Experience Score Band selections use `experience.score.band` values such as
`"excellent"`, `"good"`, `"fair"`, `"poor"`, and `"unacceptable"`. **With
Errors** matches `error.count > 0 or error.has_crash == true`; **Without
Errors** matches the complement. Selecting both error options leaves the error
group unfiltered.
The DQL query returns one row per session; the client orders collected
steps by timestamp, groups identical paths, and selects the top 10 journeys.
DQL's `maxResultRecords` is set by the editable record limit (1,000 by default).

The ranked list shows the top 10 paths, their session counts, and each path's
share of the total sessions counted across those paths. The Sankey chart
aggregates only those journeys, preserves loops with position-specific node
IDs, and shows transition counts, their share of total sessions, and source
continuation shares in edge tooltips. Transition shares can overlap because
sessions can pass through multiple edges. If all journeys contain one step, a
single-column Sankey view shows those step nodes, session counts, and shares
instead of an empty state. Edge tooltips show `navigation.type` from the
destination event as an event type and `interaction.name` as the action type
when available; if journeys with the same labeled path have different types,
all observed types are listed.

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
[app.config.json](./sankey-v-2/app.config.json). The Product Analytics page uses
`storage:user.sessions:read`, `storage:user.events:read`, and application
metadata scopes; approve updated app permissions when deploying or installing
the app.