import React, { useEffect, useMemo, useState } from "react";

import { useDql } from "@dynatrace-sdk/react-hooks";
import { _SankeyChart as SankeyChart } from "@dynatrace/strato-components/charts";
import {
  EmptyState,
  InformationOverlay,
  ProgressCircle,
} from "@dynatrace/strato-components/content";
import type { Timeframe, TimeValue } from "@dynatrace/strato-components/core";
import { TimeframeSelector } from "@dynatrace/strato-components/filters";
import {
  FormField,
  Label,
  Select,
  Switch,
  TextInput,
} from "@dynatrace/strato-components/forms";
import { Flex } from "@dynatrace/strato-components/layouts";
import { Heading, Paragraph } from "@dynatrace/strato-components/typography";
import { logDqlQuery } from "../utils/logDqlQuery";
import {
  transformCustomerJourneys,
  type JourneySessionRecord,
} from "../utils/customerJourneys";

const allFrontends = "all";
const noFrontendSelected = "";
const defaultQueryLimitInputs = {
  readDataGb: "500",
  recordLimit: "1000",
  resultSizeMb: "1",
};
const samplingRatioOptions = [10, 100, 1000, 10000, 100000];
const maxStepsPerSession = 131072;
const stepLimitOptions = [4, 8, 12, 16, 24];
const emptySessionRecords: JourneySessionRecord[] = [];

const parsePositiveNumber = (value: string) => {
  const normalized = value.trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;

  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const frontendsQuery = `fetch dt.entity.application
| filter isNotNull(id) and isNotNull(entity.name)
| fields frontend_id = id, frontend = entity.name
| sort frontend`;

const escapeDqlString = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

const buildJourneyQuery = (frontendId: string) => {
  const frontendFilter =
    frontendId === allFrontends
      ? ""
      : `| filter frontend_id == "${escapeDqlString(frontendId)}"\n`;

  return `fetch user.events
| filter isNotNull(dt.rum.application.entity)
| filter isNotNull(dt.rum.session.id)
| fieldsAdd frontend_id = dt.rum.application.entity,
    frontend = entityName(dt.rum.application.entity, type:"dt.entity.application"),
    step_name = if(
        characteristics.has_navigation == true or characteristics.has_page_summary == true,
        page.url.path,
        else: if(characteristics.has_view_summary == true,
            view.name,
            else: if(characteristics.has_user_interaction == true,
                coalesce(ui_element.custom_name, ui_element.resolved_name, ui_element.name, interaction.name),
                else: null)))
${frontendFilter}| filter isNotNull(step_name)
| filter isNotNull(start_time)
| sort frontend_id, dt.rum.session.id, start_time
| summarize
    steps = collectArray(record(start_time, step_name), maxLength: ${maxStepsPerSession}),
    total_steps = count(),
    by: {frontend_id, frontend, session_id = dt.rum.session.id}`;
};

const createDefaultTimeframe = (): Timeframe => {
  const end = new Date();
  const start = new Date(end.getTime() - 24 * 60 * 60 * 1000);
  const timeValue = (date: Date, value: string): TimeValue => ({
    absoluteDate: date.toISOString(),
    value,
    type: "expression",
  });

  return {
    from: timeValue(start, "now-24h"),
    to: timeValue(end, "now"),
  };
};

const edgeId = (source: string, target: string) => `${source}\u0000${target}`;
const formatSessionCount = (value: number) => value.toLocaleString();
const formatPercentage = (value: number) =>
  new Intl.NumberFormat(undefined, {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(value);

type FrontendRecord = {
  frontend_id: string;
  frontend: string;
};

const formatTimeframe = (timeframe: Timeframe) => {
  const formatter = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  return `${formatter.format(new Date(timeframe.from.absoluteDate))} - ${formatter.format(
    new Date(timeframe.to.absoluteDate),
  )}`;
};

export const Sankey = () => {
  const [selectedFrontend, setSelectedFrontend] = useState(noFrontendSelected);
  const [timeframe, setTimeframe] = useState(createDefaultTimeframe);
  const [maxSteps, setMaxSteps] = useState(8);
  const [queryLimitInputs, setQueryLimitInputs] = useState(
    defaultQueryLimitInputs,
  );
  const [samplingEnabled, setSamplingEnabled] = useState(false);
  const [samplingRatio, setSamplingRatio] = useState(10);
  const [collapseConsecutiveDuplicates, setCollapseConsecutiveDuplicates] =
    useState(false);

  const queryLimits = useMemo(() => {
    const readDataGb = parsePositiveNumber(queryLimitInputs.readDataGb);
    const recordLimit = parsePositiveNumber(queryLimitInputs.recordLimit);
    const resultSizeMb = parsePositiveNumber(queryLimitInputs.resultSizeMb);
    const resultSizeBytes =
      resultSizeMb === null ? null : Math.round(resultSizeMb * 1000000);

    if (
      readDataGb === null ||
      recordLimit === null ||
      !Number.isSafeInteger(recordLimit) ||
      resultSizeBytes === null ||
      !Number.isFinite(resultSizeBytes) ||
      resultSizeBytes < 1
    ) {
      return null;
    }

    return {
      defaultScanLimitGbytes: readDataGb,
      maxResultRecords: recordLimit,
      maxResultBytes: resultSizeBytes,
      defaultSamplingRatio: samplingEnabled ? samplingRatio : 1,
    };
  }, [queryLimitInputs, samplingEnabled, samplingRatio]);

  const timeframeOptions = useMemo(
    () => ({
      defaultTimeframeStart: timeframe.from.absoluteDate,
      defaultTimeframeEnd: timeframe.to.absoluteDate,
    }),
    [timeframe.from.absoluteDate, timeframe.to.absoluteDate],
  );
  const {
    data: frontendData,
    error: frontendError,
    isLoading: frontendsLoading,
  } = useDql<FrontendRecord>(
    {
      query: frontendsQuery,
      ...queryLimits,
    },
    { enabled: queryLimits !== null },
  );
  const journeyQuery = useMemo(
    () => buildJourneyQuery(selectedFrontend || allFrontends),
    [selectedFrontend],
  );
  const {
    data: sessionData,
    error: sessionError,
    isLoading: sessionsLoading,
  } = useDql<JourneySessionRecord>(
    {
      query: journeyQuery,
      ...timeframeOptions,
      ...queryLimits,
    },
    {
      enabled:
        selectedFrontend !== noFrontendSelected && queryLimits !== null,
    },
  );

  useEffect(() => {
    logDqlQuery(frontendsQuery);
  }, []);
  useEffect(() => {
    if (selectedFrontend !== noFrontendSelected) {
      logDqlQuery(journeyQuery, timeframeOptions);
    }
  }, [journeyQuery, selectedFrontend, timeframeOptions]);

  const frontendOptions = frontendData?.records ?? [];
  const sessionRecords =
    selectedFrontend === noFrontendSelected
      ? emptySessionRecords
      : sessionData?.records ?? emptySessionRecords;
  const journeyData = useMemo(
    () =>
      transformCustomerJourneys(sessionRecords, {
        maxSteps,
        collapseConsecutiveDuplicates,
      }),
    [collapseConsecutiveDuplicates, maxSteps, sessionRecords],
  );
  const error = frontendError ?? (selectedFrontend ? sessionError : null);
  const isLoading =
    queryLimits !== null &&
    (frontendsLoading ||
      (selectedFrontend !== noFrontendSelected && sessionsLoading));
  const maxJourneyRecords = queryLimits?.maxResultRecords;
  const selectedFrontendLabel =
    selectedFrontend === noFrontendSelected
      ? "None selected"
      : selectedFrontend === allFrontends
      ? "All frontends"
      : frontendOptions.find(
          ({ frontend_id }) => frontend_id === selectedFrontend,
        )?.frontend ?? selectedFrontend;
  const timeframeLabel = formatTimeframe(timeframe);
  const dominantJourney = journeyData.journeys[0];
  const edgeById = useMemo(
    () =>
      new Map(
        journeyData.edges.map((edge) => [
          edgeId(edge.source, edge.target),
          edge,
        ]),
      ),
    [journeyData.edges],
  );
  const nodeById = useMemo(
    () => new Map(journeyData.nodes.map((node) => [node.id, node])),
    [journeyData.nodes],
  );
  const truncatedSessionCount = sessionRecords.filter(
    ({ steps, total_steps }) => total_steps > steps.length,
  ).length;

  const renderJourneyTooltip = (
    payload: Parameters<
      NonNullable<React.ComponentProps<typeof SankeyChart.Tooltip>["children"]>
    >[0],
  ) => {
    if (payload.type === "sankeyEdge") {
      const edge = edgeById.get(edgeId(payload.fromId, payload.toId));

      return (
        <Flex flexDirection="column" gap={4}>
          <Paragraph>
            <strong>From:</strong> {payload.fromLabel}
          </Paragraph>
          <Paragraph>
            <strong>To:</strong> {payload.toLabel}
          </Paragraph>
          <Paragraph>
            <strong>Sessions:</strong> {formatSessionCount(payload.value)}
          </Paragraph>
          <Paragraph>
            <strong>Of sessions reaching source:</strong>{" "}
            {formatPercentage(edge?.shareOfSource ?? 0)}
          </Paragraph>
        </Flex>
      );
    }

    const node = nodeById.get(payload.nodeId);

    return (
      <Flex flexDirection="column" gap={4}>
        <Paragraph>
          <strong>Step {node?.position ?? "?"}:</strong> {payload.label}
        </Paragraph>
        <Paragraph>
          <strong>Inflow:</strong>{" "}
          {formatSessionCount(payload.totalInflow)} sessions
        </Paragraph>
        <Paragraph>
          <strong>Outflow:</strong>{" "}
          {formatSessionCount(payload.totalOutflow)} sessions
        </Paragraph>
      </Flex>
    );
  };

  return (
    <Flex flexDirection="column" gap={16} padding={32}>
      <Heading level={2}>Customer Journeys</Heading>
      <Paragraph>
        Explore the most common complete journeys built from recorded RUM page,
        view, and interaction steps.
      </Paragraph>

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 24,
          alignItems: "flex-start",
        }}
      >
        <aside
          aria-label="Journey quick filters"
          style={{ flex: "1 1 16rem", minWidth: 0 }}
        >
          <Flex flexDirection="column" gap={12}>
            <Heading level={3}>Quick filters</Heading>
            <TimeframeSelector
              name="journey-timeframe"
              value={timeframe}
              onChange={(value) => {
                if (value) setTimeframe(value);
              }}
            />
            <FormField>
              <Label>Frontend</Label>
              <Select
                name="frontend-select"
                value={selectedFrontend || null}
                onChange={(value) =>
                  setSelectedFrontend(value ?? noFrontendSelected)
                }
              >
                <Select.Content>
                  <Select.Option value={allFrontends}>
                    All frontends
                  </Select.Option>
                  {frontendOptions.map(({ frontend_id, frontend }) => (
                    <Select.Option key={frontend_id} value={frontend_id}>
                      {frontend}
                    </Select.Option>
                  ))}
                </Select.Content>
              </Select>
            </FormField>
            <FormField>
              <Label>Maximum steps</Label>
              <Select
                name="journey-step-limit"
                value={String(maxSteps)}
                onChange={(value) => {
                  const nextValue = Number(value);
                  if (stepLimitOptions.includes(nextValue)) {
                    setMaxSteps(nextValue);
                  }
                }}
              >
                <Select.Content>
                  {stepLimitOptions.map((stepLimit) => (
                    <Select.Option key={stepLimit} value={String(stepLimit)}>
                      {stepLimit} steps
                    </Select.Option>
                  ))}
                </Select.Content>
              </Select>
            </FormField>
            <Switch
              name="collapse-consecutive-duplicates"
              value={collapseConsecutiveDuplicates}
              onChange={setCollapseConsecutiveDuplicates}
            >
              Collapse consecutive duplicate steps
            </Switch>

            <Heading level={3}>Query limits</Heading>
            <FormField>
              <Label>Read data limit (GB)</Label>
              <TextInput
                name="read-data-limit"
                value={queryLimitInputs.readDataGb}
                onChange={(value) =>
                  setQueryLimitInputs((current) => ({
                    ...current,
                    readDataGb: value,
                  }))
                }
              />
            </FormField>
            <FormField>
              <Label>Record limit</Label>
              <TextInput
                name="record-limit"
                value={queryLimitInputs.recordLimit}
                onChange={(value) =>
                  setQueryLimitInputs((current) => ({
                    ...current,
                    recordLimit: value,
                  }))
                }
              />
            </FormField>
            <FormField>
              <Label>Result size limit (MB)</Label>
              <TextInput
                name="result-size-limit"
                value={queryLimitInputs.resultSizeMb}
                onChange={(value) =>
                  setQueryLimitInputs((current) => ({
                    ...current,
                    resultSizeMb: value,
                  }))
                }
              />
            </FormField>
            <Switch
              name="sampling-enabled"
              value={samplingEnabled}
              onChange={setSamplingEnabled}
            >
              Sampling
            </Switch>
            {samplingEnabled && (
              <FormField>
                <Label>Sampling rate (1 in N)</Label>
                <Select
                  name="sampling-rate"
                  value={String(samplingRatio)}
                  onChange={(value) => {
                    const nextRatio = Number(value);
                    if (samplingRatioOptions.includes(nextRatio)) {
                      setSamplingRatio(nextRatio);
                    }
                  }}
                >
                  <Select.Content>
                    {samplingRatioOptions.map((ratio) => (
                      <Select.Option key={ratio} value={String(ratio)}>
                        1 in {formatSessionCount(ratio)}
                      </Select.Option>
                    ))}
                  </Select.Content>
                </Select>
              </FormField>
            )}
            {queryLimits === null && (
              <Paragraph>
                Enter positive numbers for all query limits; the record limit
                must be a whole number. Queries are paused until the values are
                valid.
              </Paragraph>
            )}
          </Flex>
        </aside>

        <main style={{ flex: "3 1 40rem", minWidth: 0 }}>
          <Flex flexDirection="column" gap={16}>
            <Flex flexDirection="row" alignItems="center" gap={8}>
              <Paragraph>
                Frontend: {selectedFrontendLabel} | Timeframe: {timeframeLabel} |
                Sessions in top 10:{" "}
                {formatSessionCount(journeyData.totalSessions)}
              </Paragraph>
              <InformationOverlay
                color="primary"
                aria-label="About sessions in top 10"
              >
                <InformationOverlay.Content>
                  This is the combined number of sessions assigned to the ten
                  most frequent distinct recorded journeys for the selected
                  frontend and timeframe. Each session counts once; journeys
                  outside the top ten are excluded. The record limit, step cap,
                  and sampling can affect this total.
                </InformationOverlay.Content>
              </InformationOverlay>
            </Flex>
            {dominantJourney && (
              <Paragraph>
                <strong>
                  Most common ({formatSessionCount(dominantJourney.sessions)}{" "}
                  {dominantJourney.sessions === 1 ? "session" : "sessions"}):
                </strong>{" "}
                {dominantJourney.steps.join(" -> ")}
              </Paragraph>
            )}
            {maxJourneyRecords !== undefined &&
              sessionRecords.length >= maxJourneyRecords && (
              <Paragraph>
                The query reached the{" "}
                {formatSessionCount(maxJourneyRecords)} session result limit.
                Journey rankings may be incomplete; narrow the timeframe or
                select one frontend.
              </Paragraph>
            )}
            {truncatedSessionCount > 0 && (
              <Paragraph>
                {formatSessionCount(truncatedSessionCount)} sessions exceeded
                the DQL collection limit of{" "}
                {formatSessionCount(maxStepsPerSession)} events. Those very
                long sessions may have incomplete journey steps.
              </Paragraph>
            )}

            {queryLimits === null ? (
              <Paragraph>
                Correct the query limits to load frontends and journeys.
              </Paragraph>
            ) : isLoading ? (
              <Flex alignItems="center" gap={8}>
                <ProgressCircle
                  size="small"
                  aria-label="Loading customer journeys"
                />
                <Paragraph>
                  {selectedFrontend
                    ? "Loading customer journeys..."
                    : "Loading frontends..."}
                </Paragraph>
              </Flex>
            ) : error ? (
              <EmptyState size="small">
                <EmptyState.Visual>
                  <EmptyState.VisualPreset
                    context="query"
                    type="something-wrong"
                  />
                </EmptyState.Visual>
                <EmptyState.Title>
                  {frontendError
                    ? "Unable to load frontends"
                    : "Unable to load customer journeys"}
                </EmptyState.Title>
                <EmptyState.Details>{error.message}</EmptyState.Details>
              </EmptyState>
            ) : selectedFrontend === noFrontendSelected ? (
              <Paragraph>Select a frontend to load customer journeys.</Paragraph>
            ) : (
              <SankeyChart
                aria-label={`Top customer journeys for ${selectedFrontendLabel}`}
                edges={journeyData.edges}
                fromAccessor="source"
                toAccessor="target"
                valueAccessor="value"
                nodes={journeyData.nodes}
                nodeIdAccessor="id"
                nodeLabelAccessor="label"
                columnIdAccessor="column"
                columnLabels={journeyData.columnLabels}
                formatter={formatSessionCount}
                unit="sessions"
                truncationMode="middle"
                width="100%"
                height={520}
              >
                <SankeyChart.NodeStyle
                  labelsDisplay="auto"
                  width={14}
                  alignment="justify"
                />
                <SankeyChart.Tooltip>
                  {renderJourneyTooltip}
                </SankeyChart.Tooltip>
                <SankeyChart.EmptyState>
                  <EmptyState size="small">
                    <EmptyState.Visual>
                      <EmptyState.VisualPreset
                        context="chart"
                        type="no-result"
                      />
                    </EmptyState.Visual>
                    <EmptyState.Title>
                      No customer journeys found
                    </EmptyState.Title>
                    <EmptyState.Details>
                      Widen the timeframe or choose a different frontend.
                    </EmptyState.Details>
                  </EmptyState>
                </SankeyChart.EmptyState>
                <SankeyChart.ErrorState>
                  <EmptyState size="small">
                    <EmptyState.Visual>
                      <EmptyState.VisualPreset
                        context="chart"
                        type="something-wrong"
                      />
                    </EmptyState.Visual>
                    <EmptyState.Title>
                      Unable to render the chart
                    </EmptyState.Title>
                    <EmptyState.Details>
                      Check that every flow connects steps in increasing
                      position order.
                    </EmptyState.Details>
                  </EmptyState>
                </SankeyChart.ErrorState>
              </SankeyChart>
            )}
          </Flex>
        </main>
      </div>
    </Flex>
  );
};
