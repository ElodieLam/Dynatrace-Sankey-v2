import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useDql } from "@dynatrace-sdk/react-hooks";
import { Button } from "@dynatrace/strato-components/buttons";
import { _SankeyChart as SankeyChart } from "@dynatrace/strato-components/charts";
import {
  Accordion,
  EmptyState,
  InformationOverlay,
  ProgressCircle,
} from "@dynatrace/strato-components/content";
import type { Timeframe, TimeValue } from "@dynatrace/strato-components/core";
import {
  FilterBar,
  TimeframeSelector,
} from "@dynatrace/strato-components/filters";
import type { FilterItemValues } from "@dynatrace/strato-components/filters";
import {
  FormField,
  Label,
  Select,
  Switch,
  TextInput,
} from "@dynatrace/strato-components/forms";
import { Flex } from "@dynatrace/strato-components/layouts";
import { Heading, Paragraph } from "@dynatrace/strato-components/typography";
import { SessionFiltersSidebar } from "../components/SessionFiltersSidebar";
import { logDqlQuery, logDqlQueryResult } from "../utils/logDqlQuery";
import {
  buildSessionFacetFilter,
  defaultSessionDurationRange,
  getDurationRangeError,
  type SessionFacetFilters,
} from "../utils/sessionFacetFilters";
import {
  isSingleStepJourneySet,
  transformCustomerJourneys,
  type JourneySessionRecord,
} from "../utils/customerJourneys";

const allFrontends = "all";
const noFrontendSelected = "";
const defaultQueryLimitInputs = {
  scanLimitGBytes: "100",
  readDataGb: "500",
  recordLimit: "1000",
  resultSizeMb: "1",
};
const samplingRatioOptions = [10, 100, 1000, 10000];
const maxStepsPerSession = 131072;
const stepLimitOptions = [4, 8, 12, 16, 24];
const topPathLimitOptions = [1, 5, 10, 20, 50, 100];
const emptySessionRecords: JourneySessionRecord[] = [];
const defaultFilterPanelWidth = 224;
const minFilterPanelWidth = 192;
const maxFilterPanelWidth = 480;

const parsePositiveNumber = (value: string) => {
  const normalized = value.trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;

  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const getQueryLimits = (inputs: typeof defaultQueryLimitInputs) => {
  const scanLimitGBytes = parsePositiveNumber(inputs.scanLimitGBytes);
  const readDataGb = parsePositiveNumber(inputs.readDataGb);
  const recordLimit = parsePositiveNumber(inputs.recordLimit);
  const resultSizeMb = parsePositiveNumber(inputs.resultSizeMb);
  const resultSizeBytes =
    resultSizeMb === null ? null : Math.round(resultSizeMb * 1000000);

  if (
    readDataGb === null ||
    scanLimitGBytes === null ||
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
    defaultSamplingRatio: 1,
  };
};

const frontendsQuery = `smartscapeNodes FRONTEND
| fields frontend_id = id, frontend = name
| sort frontend`;

const escapeDqlString = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

const buildJourneyQuery = (
  frontendId: string,
  sessionId: string,
  includeUserActions: boolean,
  includeUserInteractions: boolean,
  useUrlPathForUserActions: boolean,
  sessionSamplingRatio: number,
  scanLimitGBytes: number,
  maxSessionRecords: number,
  sessionFacetFilters: SessionFacetFilters,
) => {
  const hasSessionIdFilter = sessionId.trim().length > 0;
  const frontendFilter =
    frontendId === allFrontends
      ? ""
      : `| filter dt.smartscape.frontend == array(toSmartscapeId("${escapeDqlString(frontendId)}"))\n`;
  const sessionFacetFilter = buildSessionFacetFilter(
    sessionFacetFilters,
    hasSessionIdFilter,
  );
  const sessionIdPredicate = hasSessionIdFilter
    ? `| filter dt.rum.session.id == "${escapeDqlString(sessionId.trim())}"\n`
    : "";
  const sessionFilters = `| filter isNotNull(dt.smartscape.frontend) and isNotNull(dt.rum.session.id)
${frontendFilter}${sessionIdPredicate}${sessionFacetFilter}`;
  const actionInstanceField = hasSessionIdFilter
    ? "step_action_instance_id = user_action.instance_id,\n    "
    : "";
  const actionInstanceRecordField = hasSessionIdFilter
    ? ", step_action_instance_id"
    : "";
  const samplingRatio = hasSessionIdFilter ? 1 : sessionSamplingRatio;
  const userActionFilter = includeUserActions
    ? " or characteristics.has_user_action == true"
    : "";
  const userInteractionFilter = includeUserInteractions
    ? " or characteristics.has_user_interaction == true"
    : "";
  const userActionStepName = useUrlPathForUserActions
    ? "url.path"
    : 'if(isNull(user_action.name), concat("Click on ", ui_element.name), else: user_action.name)';

  return `fetch user.sessions, scanLimitGBytes: ${scanLimitGBytes}, samplingRatio: ${samplingRatio}
${sessionFilters}| fields session_id = dt.rum.session.id
| dedup session_id
| sort session_id
| limit ${maxSessionRecords}
| join [
    fetch user.events, scanLimitGBytes: ${scanLimitGBytes}, samplingRatio: 1
    | filter isNotNull(dt.rum.application.entity)
    | filter isNotNull(dt.rum.session.id)
    | filter characteristics.has_navigation == true or characteristics.has_page_summary == true or characteristics.has_view_summary == true${userActionFilter}${userInteractionFilter}
    | fieldsAdd ${actionInstanceField}frontend_id = dt.rum.application.entity,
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
    step_view_name = if(
        characteristics.has_user_interaction == true and interaction.name == "click",
        view.name,
        else: null),
    step_name = if(
        characteristics.has_navigation == true or characteristics.has_page_summary == true,
        page.url.path,
        else: if(characteristics.has_view_summary == true,
            view.name,
            else: if(characteristics.has_user_action,
                ${userActionStepName},
                else: if(characteristics.has_user_interaction == true,
                    ui_element.name,
                    else: null))))
    | filter isNotNull(step_name)
    | filter isNotNull(start_time)
    | sort frontend_id, dt.rum.session.id, start_time
    | summarize
        steps = collectArray(record(start_time, step_name, step_type_field, step_type, step_view_name${actionInstanceRecordField}), maxLength: ${maxStepsPerSession}),
        total_steps = count(),
        by: {frontend_id, frontend, session_id = dt.rum.session.id}
], on: {left[session_id] == right[session_id]},
    executionOrder: leftFirst
| fields
    frontend_id = right.frontend_id,
    frontend = right.frontend,
    session_id = right.session_id,
    steps = right.steps,
    total_steps = right.total_steps`;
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
const getShareOfTotalSessions = (sessions: number, totalSessions: number) =>
  totalSessions === 0 ? 0 : sessions / totalSessions;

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
  const [filterPanelWidth, setFilterPanelWidth] = useState(
    defaultFilterPanelWidth,
  );
  const resizeStart = useRef<{ pointerX: number; width: number } | null>(null);
  const [selectedFrontend, setSelectedFrontend] = useState(noFrontendSelected);
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [timeframe, setTimeframe] = useState(createDefaultTimeframe);
  const [maxSteps, setMaxSteps] = useState(8);
  const [topPathLimit, setTopPathLimit] = useState(10);
  const [includeUserActions, setIncludeUserActions] =
    useState(false);
  const [includeUserInteractions, setIncludeUserInteractions] =
    useState(false);
  const [useUrlPathForUserActions, setUseUrlPathForUserActions] =
    useState(false);
  const [fetchStopped, setFetchStopped] = useState(false);
  const [stopFetchError, setStopFetchError] = useState<string | null>(null);
  const [isStoppingFetch, setIsStoppingFetch] = useState(false);
  const [sessionFacetFilters, setSessionFacetFilters] =
    useState<SessionFacetFilters>({
      experienceScoreBands: [],
      errorStates: [],
      durationRange: { ...defaultSessionDurationRange },
    });
  const [queryLimitInputs, setQueryLimitInputs] = useState(
    defaultQueryLimitInputs,
  );
  const [samplingEnabled, setSamplingEnabled] = useState(true);
  const [samplingRatio, setSamplingRatio] = useState(10);
  const [collapseConsecutiveDuplicates, setCollapseConsecutiveDuplicates] =
    useState(false);
  const [appliedSettings, setAppliedSettings] = useState(() => ({
    selectedFrontend,
    selectedSessionId,
    timeframe,
    maxSteps,
    includeUserActions,
    includeUserInteractions,
    useUrlPathForUserActions,
    sessionFacetFilters,
    queryLimitInputs,
    samplingEnabled,
    samplingRatio,
    topPathLimit,
  }));
  const hasDraftSessionIdFilter = selectedSessionId.trim().length > 0;
  const hasSessionIdFilter = appliedSettings.selectedSessionId.trim().length > 0;
  const hasUnappliedJourneyChanges =
    JSON.stringify({
      selectedSessionId,
      maxSteps,
      includeUserActions,
      includeUserInteractions,
      useUrlPathForUserActions,
      sessionFacetFilters,
      queryLimitInputs,
      samplingEnabled,
      samplingRatio,
      topPathLimit,
    }) !==
    JSON.stringify({
      selectedSessionId: appliedSettings.selectedSessionId,
      maxSteps: appliedSettings.maxSteps,
      includeUserActions: appliedSettings.includeUserActions,
      includeUserInteractions: appliedSettings.includeUserInteractions,
      useUrlPathForUserActions: appliedSettings.useUrlPathForUserActions,
      sessionFacetFilters: appliedSettings.sessionFacetFilters,
      queryLimitInputs: appliedSettings.queryLimitInputs,
      samplingEnabled: appliedSettings.samplingEnabled,
      samplingRatio: appliedSettings.samplingRatio,
      topPathLimit: appliedSettings.topPathLimit,
    });
  const scanLimitGBytes = parsePositiveNumber(
    appliedSettings.queryLimitInputs.scanLimitGBytes,
  );
  const durationRangeError = getDurationRangeError(
    sessionFacetFilters.durationRange,
  );
  const activeDurationRangeError = hasDraftSessionIdFilter
    ? null
    : durationRangeError;
  const appliedDurationRangeError = hasSessionIdFilter
    ? null
    : getDurationRangeError(appliedSettings.sessionFacetFilters.durationRange);
  const shouldLoadJourneys =
    appliedSettings.selectedFrontend !== noFrontendSelected ||
    hasSessionIdFilter;
  const draftQueryLimits = useMemo(
    () => getQueryLimits(queryLimitInputs),
    [queryLimitInputs],
  );
  const queryLimits = useMemo(
    () => getQueryLimits(appliedSettings.queryLimitInputs),
    [appliedSettings.queryLimitInputs],
  );

  const frontendTimeframeOptions = useMemo(
    () => ({
      defaultTimeframeStart: timeframe.from.absoluteDate,
      defaultTimeframeEnd: timeframe.to.absoluteDate,
    }),
    [timeframe.from.absoluteDate, timeframe.to.absoluteDate],
  );
  const journeyTimeframeOptions = useMemo(
    () => ({
      defaultTimeframeStart: appliedSettings.timeframe.from.absoluteDate,
      defaultTimeframeEnd: appliedSettings.timeframe.to.absoluteDate,
    }),
    [
      appliedSettings.timeframe.from.absoluteDate,
      appliedSettings.timeframe.to.absoluteDate,
    ],
  );
  const previousFrontendTimeframe = useRef(frontendTimeframeOptions);
  const {
    data: frontendData,
    error: frontendError,
    isLoading: frontendsLoading,
    isFetching: frontendsFetching,
    cancel: cancelFrontends,
    forceRefetch: refreshFrontends,
  } = useDql<FrontendRecord>(
    {
      query: frontendsQuery,
      ...queryLimits,
      maxResultRecords: 2000,
    },
    { enabled: queryLimits !== null, runInBackground: true },
  );
  const journeyQuery = useMemo(
    () =>
      buildJourneyQuery(
        appliedSettings.selectedFrontend || allFrontends,
        appliedSettings.selectedSessionId,
        appliedSettings.includeUserActions,
        appliedSettings.includeUserInteractions,
        appliedSettings.useUrlPathForUserActions,
        appliedSettings.samplingEnabled ? appliedSettings.samplingRatio : 1,
        scanLimitGBytes ?? 100,
        queryLimits?.maxResultRecords ?? 1,
        appliedSettings.sessionFacetFilters,
      ),
    [
      appliedSettings,
      queryLimits?.maxResultRecords,
      scanLimitGBytes,
    ],
  );
  const {
    data: sessionData,
    error: sessionError,
    isLoading: sessionsLoading,
    isFetching: sessionsFetching,
    cancel: cancelJourneys,
    forceRefetch: refreshJourneys,
  } = useDql<JourneySessionRecord>(
    {
      query: journeyQuery,
      ...journeyTimeframeOptions,
      ...queryLimits,
    },
    {
      enabled:
        shouldLoadJourneys &&
        queryLimits !== null &&
        appliedDurationRangeError === null,
      runInBackground: true,
    },
  );
  const isFetchingData = frontendsFetching || sessionsFetching;
  const stopFetching = useCallback(async () => {
    setIsStoppingFetch(true);
    setStopFetchError(null);
    const cancellationResults = await Promise.allSettled([
      Promise.resolve().then(cancelFrontends),
      Promise.resolve().then(cancelJourneys),
    ]);
    const cancellationErrors = cancellationResults
      .filter(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected",
      )
      .map(({ reason }) =>
        reason instanceof Error ? reason.message : String(reason),
      );

    if (cancellationErrors.length > 0) {
      setStopFetchError(cancellationErrors.join("; "));
    } else {
      setFetchStopped(true);
    }
    setIsStoppingFetch(false);
  }, [cancelFrontends, cancelJourneys]);
  const applyJourneyFilters = useCallback(() => {
    if (!hasUnappliedJourneyChanges) return;

    const nextSettings = {
      selectedFrontend,
      selectedSessionId,
      timeframe,
      maxSteps,
      includeUserActions,
      includeUserInteractions,
      useUrlPathForUserActions,
      sessionFacetFilters,
      queryLimitInputs,
      samplingEnabled,
      samplingRatio,
      topPathLimit,
    };

    if (JSON.stringify(nextSettings) === JSON.stringify(appliedSettings)) {
      if (
        shouldLoadJourneys &&
        queryLimits !== null &&
        appliedDurationRangeError === null
      ) {
        logDqlQuery(journeyQuery, journeyTimeframeOptions);
        void refreshJourneys();
      }
      return;
    }

    const nextQueryLimits = getQueryLimits(nextSettings.queryLimitInputs);
    const nextScanLimitGBytes = parsePositiveNumber(
      nextSettings.queryLimitInputs.scanLimitGBytes,
    );
    const nextJourneyQuery = buildJourneyQuery(
      nextSettings.selectedFrontend || allFrontends,
      nextSettings.selectedSessionId,
      nextSettings.includeUserActions,
      nextSettings.includeUserInteractions,
      nextSettings.useUrlPathForUserActions,
      nextSettings.samplingEnabled ? nextSettings.samplingRatio : 1,
      nextScanLimitGBytes ?? 100,
      nextQueryLimits?.maxResultRecords ?? 1,
      nextSettings.sessionFacetFilters,
    );
    const nextHasSessionIdFilter =
      nextSettings.selectedSessionId.trim().length > 0;
    const nextShouldLoadJourneys =
      nextSettings.selectedFrontend !== noFrontendSelected ||
      nextHasSessionIdFilter;
    const nextDurationRangeError = nextHasSessionIdFilter
      ? null
      : getDurationRangeError(nextSettings.sessionFacetFilters.durationRange);
    const requestIsUnchanged =
      nextJourneyQuery === journeyQuery &&
      JSON.stringify(nextQueryLimits) === JSON.stringify(queryLimits) &&
      nextSettings.timeframe.from.absoluteDate ===
        appliedSettings.timeframe.from.absoluteDate &&
      nextSettings.timeframe.to.absoluteDate ===
        appliedSettings.timeframe.to.absoluteDate;

    setAppliedSettings(nextSettings);
    if (
      requestIsUnchanged &&
      nextShouldLoadJourneys &&
      nextQueryLimits !== null &&
      nextDurationRangeError === null
    ) {
      logDqlQuery(nextJourneyQuery, {
        defaultTimeframeStart: nextSettings.timeframe.from.absoluteDate,
        defaultTimeframeEnd: nextSettings.timeframe.to.absoluteDate,
      });
      void refreshJourneys();
    }
  }, [
    appliedDurationRangeError,
    appliedSettings,
    hasUnappliedJourneyChanges,
    includeUserActions,
    includeUserInteractions,
    journeyQuery,
    journeyTimeframeOptions,
    queryLimitInputs,
    queryLimits,
    refreshJourneys,
    samplingEnabled,
    samplingRatio,
    selectedFrontend,
    selectedSessionId,
    sessionFacetFilters,
    shouldLoadJourneys,
    timeframe,
    maxSteps,
    topPathLimit,
    useUrlPathForUserActions,
  ]);

  useEffect(() => {
    const handleApplyShortcut = (event: KeyboardEvent) => {
      if (
        event.key === "Enter" &&
        (event.ctrlKey || event.metaKey)
      ) {
        event.preventDefault();
        applyJourneyFilters();
      }
    };

    window.addEventListener("keydown", handleApplyShortcut);
    return () => window.removeEventListener("keydown", handleApplyShortcut);
  }, [applyJourneyFilters]);

  useEffect(() => {
    logDqlQuery(frontendsQuery);
  }, []);
  useEffect(() => {
    if (previousFrontendTimeframe.current === frontendTimeframeOptions) return;

    previousFrontendTimeframe.current = frontendTimeframeOptions;
    if (queryLimits !== null) {
      logDqlQuery(frontendsQuery);
      void refreshFrontends();
    }
  }, [frontendTimeframeOptions, queryLimits, refreshFrontends]);
  useEffect(() => {
    if (frontendData && !frontendError && !frontendsFetching) {
      logDqlQueryResult("Frontend options", frontendData);
    }
  }, [frontendData, frontendError, frontendsFetching]);
  useEffect(() => {
    if (shouldLoadJourneys) {
      logDqlQuery(journeyQuery, journeyTimeframeOptions);
    }
  }, [journeyQuery, journeyTimeframeOptions, shouldLoadJourneys]);
  useEffect(() => {
    if (
      shouldLoadJourneys &&
      appliedDurationRangeError === null &&
      sessionData &&
      !sessionError &&
      !sessionsFetching
    ) {
      logDqlQueryResult("Customer journeys", sessionData);
    }
  }, [
    appliedDurationRangeError,
    shouldLoadJourneys,
    sessionData,
    sessionError,
    sessionsFetching,
  ]);
  useEffect(() => {
    if (isFetchingData) {
      setFetchStopped(false);
      setStopFetchError(null);
    }
  }, [isFetchingData]);

  const handleFrontendChange = (frontend: string | null) => {
    const nextFrontend = frontend ?? noFrontendSelected;
    setSelectedFrontend(nextFrontend);
    setAppliedSettings((current) =>
      current.selectedFrontend === nextFrontend
        ? current
        : { ...current, selectedFrontend: nextFrontend },
    );
  };

  const handleTimeframeChange = (nextTimeframe: Timeframe | null) => {
    if (!nextTimeframe) return;
    setTimeframe(nextTimeframe);
    setAppliedSettings((current) =>
      current.timeframe === nextTimeframe
        ? current
        : { ...current, timeframe: nextTimeframe },
    );
  };

  const handleFilterBarChange = (values: FilterItemValues) => {
    const frontend = values.frontend?.value;
    if (frontend === null || typeof frontend === "string") {
      handleFrontendChange(frontend ?? noFrontendSelected);
    }

    const sessionId = values.sessionId?.value;
    if (typeof sessionId === "string") setSelectedSessionId(sessionId);
  };

  const handleResizePointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    resizeStart.current = {
      pointerX: event.clientX,
      width: filterPanelWidth,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleResizePointerMove = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (!resizeStart.current) return;
    const nextWidth =
      resizeStart.current.width + event.clientX - resizeStart.current.pointerX;
    setFilterPanelWidth(
      Math.min(maxFilterPanelWidth, Math.max(minFilterPanelWidth, nextWidth)),
    );
  };

  const handleResizeKeyDown = (
    event: React.KeyboardEvent<HTMLDivElement>,
  ) => {
    const step = event.shiftKey ? 32 : 16;
    let nextWidth: number | null = null;
    if (event.key === "ArrowLeft") nextWidth = filterPanelWidth - step;
    if (event.key === "ArrowRight") nextWidth = filterPanelWidth + step;
    if (event.key === "Home") nextWidth = minFilterPanelWidth;
    if (event.key === "End") nextWidth = maxFilterPanelWidth;
    if (nextWidth === null) return;

    event.preventDefault();
    setFilterPanelWidth(
      Math.min(maxFilterPanelWidth, Math.max(minFilterPanelWidth, nextWidth)),
    );
  };

  const frontendOptions = frontendData?.records ?? [];
  const sessionRecords =
    (!hasSessionIdFilter &&
      appliedSettings.selectedFrontend === noFrontendSelected) ||
    queryLimits === null ||
    appliedDurationRangeError !== null ||
    sessionsLoading ||
    sessionsFetching ||
    sessionError
      ? emptySessionRecords
      : sessionData?.records ?? emptySessionRecords;
  const journeyData = useMemo(
    () =>
      transformCustomerJourneys(sessionRecords, {
        maxSteps: appliedSettings.maxSteps,
        collapseConsecutiveDuplicates,
        maxJourneys: appliedSettings.topPathLimit,
      }),
    [
      appliedSettings.maxSteps,
      appliedSettings.topPathLimit,
      collapseConsecutiveDuplicates,
      sessionRecords,
    ],
  );
  const error = hasSessionIdFilter
    ? sessionError
    : frontendError ??
      (appliedSettings.selectedFrontend ? sessionError : null);
  const isLoading =
    queryLimits !== null &&
    ((!hasSessionIdFilter && frontendsLoading) ||
      (shouldLoadJourneys && (sessionsLoading || sessionsFetching)));
  const maxJourneyRecords = queryLimits?.maxResultRecords;
  const selectedFrontendLabel =
    appliedSettings.selectedFrontend === noFrontendSelected
      ? "None selected"
      : appliedSettings.selectedFrontend === allFrontends
      ? "All frontends"
      : frontendOptions.find(
          ({ frontend_id }) => frontend_id === appliedSettings.selectedFrontend,
        )?.frontend ?? appliedSettings.selectedFrontend;
  const timeframeLabel = formatTimeframe(appliedSettings.timeframe);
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
  const singleStepOnly = isSingleStepJourneySet(journeyData);
  const journeyChartMinWidth = Math.max(
    720,
    Object.keys(journeyData.columnLabels).length * 180,
  );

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
            <strong>Share of total sessions:</strong>{" "}
            {formatPercentage(
              getShareOfTotalSessions(
                payload.value,
                journeyData.totalSessions,
              ),
            )}
          </Paragraph>
          {edge?.eventTypes.map(({ field, value }) => (
            <Paragraph key={`${field}:${value}`}>
              <strong>
                {field === "interaction.name" ? "Action type" : "Event type"}:
              </strong>{" "}
              {field === "interaction.name" ? value : `${field} = ${value}`}
            </Paragraph>
          ))}
          {edge?.clickViewNames.map((viewName) => (
            <Paragraph key={viewName}>
              <strong>View name:</strong> {viewName}
            </Paragraph>
          ))}
          {appliedSettings.selectedSessionId.trim().length > 0 &&
            edge?.userActionInstanceIds.map((instanceId) => (
              <Paragraph key={instanceId}>
                <strong>user_action.instance_id:</strong> {instanceId}
              </Paragraph>
            ))}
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
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 16,
        }}
      >
        <Heading level={2}>Customer Journeys</Heading>
        <Flex flexDirection="row" alignItems="center" gap={8}>
          <TimeframeSelector
            name="journey-timeframe"
            value={timeframe}
            onChange={handleTimeframeChange}
          />
          {isFetchingData && (
            <Button
              loading={isStoppingFetch}
              onClick={() => void stopFetching()}
            >
              <Button.Label>Stop fetching</Button.Label>
            </Button>
          )}
        </Flex>
      </div>
      <Flex flexDirection="row" alignItems="center" gap={8}>
        <Paragraph>
          Explore the most common complete journeys built from recorded RUM
          page, view, user-action, and user-interaction steps.
        </Paragraph>
        <InformationOverlay
          color="primary"
          aria-label="How journey steps are built"
        >
          <InformationOverlay.Content>
            Each event becomes at most one step. Navigation and page-summary
            events use page.url.path; view-summary events use view.name; and
            user-action events use user_action.name when Include user actions
            is enabled, falling back to "Click on" plus ui_element.name when
            the action name is null. Include user interactions adds steps named
            from ui_element.name, with clicks prefixed by "Click on". Use URL
            path for user actions instead selects url.path. Navigation and
            page/view summary events remain included either way. Events without
            a step name or start time are omitted, and the remaining steps are
            ordered by start time.
          </InformationOverlay.Content>
        </InformationOverlay>
      </Flex>

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 24,
          alignItems: "flex-start",
        }}
      >
        <div
          style={{
            display: "flex",
            flexShrink: 0,
            gap: 8,
          }}
        >
          <aside
            id="journey-filter-panel"
            aria-label="Session filters"
            style={{
              display: "flex",
              flex: `0 0 ${filterPanelWidth}px`,
              flexDirection: "column",
              minWidth: 0,
              minHeight: "20rem",
              height: "calc(100vh - 160px)",
              position: "sticky",
              top: 16,
            }}
          >
            <Flex flexDirection="column" gap={12} style={{ height: "100%" }}>
              <Switch
                name="include-user-actions"
                value={includeUserActions}
                onChange={setIncludeUserActions}
              >
                Include user actions
              </Switch>
              <Switch
                name="include-user-interactions"
                value={includeUserInteractions}
                onChange={setIncludeUserInteractions}
              >
                Include user interactions
              </Switch>
              <Switch
                name="user-action-url-path"
                value={useUrlPathForUserActions}
                onChange={setUseUrlPathForUserActions}
              >
                Use URL path for user actions
              </Switch>
              <Switch
                name="collapse-consecutive-duplicates"
                value={collapseConsecutiveDuplicates}
                onChange={setCollapseConsecutiveDuplicates}
              >
                Collapse consecutive duplicate steps
              </Switch>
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
              <FormField>
                <Label>Top paths</Label>
                <Select
                  name="journey-path-limit"
                  value={String(topPathLimit)}
                  onChange={(value) => {
                    const nextValue = Number(value);
                    if (topPathLimitOptions.includes(nextValue)) {
                      setTopPathLimit(nextValue);
                    }
                  }}
                >
                  <Select.Content>
                    {topPathLimitOptions.map((pathLimit) => (
                      <Select.Option key={pathLimit} value={String(pathLimit)}>
                        Top {pathLimit} {pathLimit === 1 ? "path" : "paths"}
                      </Select.Option>
                    ))}
                  </Select.Content>
                </Select>
              </FormField>
              <SessionFiltersSidebar
                value={sessionFacetFilters}
                onChange={setSessionFacetFilters}
                durationRangeError={activeDurationRangeError}
                onApply={applyJourneyFilters}
                isLoading={sessionsFetching}
                showApply={hasUnappliedJourneyChanges}
              />
            </Flex>
          </aside>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize filter panel"
            aria-controls="journey-filter-panel"
            aria-valuemin={minFilterPanelWidth}
            aria-valuemax={maxFilterPanelWidth}
            aria-valuenow={Math.round(filterPanelWidth)}
            aria-valuetext={`${Math.round(filterPanelWidth)} pixels`}
            tabIndex={0}
            onPointerDown={handleResizePointerDown}
            onPointerMove={handleResizePointerMove}
            onPointerUp={() => {
              resizeStart.current = null;
            }}
            onPointerCancel={() => {
              resizeStart.current = null;
            }}
            onLostPointerCapture={() => {
              resizeStart.current = null;
            }}
            onKeyDown={handleResizeKeyDown}
            style={{
              alignItems: "center",
              cursor: "col-resize",
              display: "flex",
              flex: "0 0 8px",
              height: "calc(100vh - 160px)",
              justifyContent: "center",
              minHeight: "20rem",
              position: "sticky",
              top: 16,
              touchAction: "none",
              userSelect: "none",
            }}
          >
            <span
              aria-hidden="true"
              style={{
                backgroundColor: "var(--dt-colors-border-neutral-default)",
                borderRadius: 2,
                height: 48,
                width: 2,
              }}
            />
          </div>
        </div>

        <main style={{ flex: "3 1 40rem", minWidth: 0 }}>
          <Flex flexDirection="column" gap={16}>
            <FilterBar onFilterChange={handleFilterBarChange}>
              <FilterBar.Item name="frontend" label="Frontend">
                <Select
                  name="frontend-select"
                  value={selectedFrontend || null}
                  onChange={handleFrontendChange}
                  clearable
                >
                  <Select.Content>
                    <Select.Filter />
                    <Select.EmptyState>No matching frontends.</Select.EmptyState>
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
              </FilterBar.Item>
              <FilterBar.Item
                name="sessionId"
                label={
                  <Flex flexDirection="row" alignItems="center" gap={4}>
                    <span>Session ID</span>
                    <InformationOverlay
                      color="primary"
                      aria-label="How Session ID affects filters and options"
                    >
                      <InformationOverlay.Content>
                        An entered Session ID is matched exactly. The selected
                        Frontend and timeframe, query limits, and journey
                        display options still apply. Duration, Experience Score
                        Band, and Has Errors filters are ignored, and session
                        sampling is bypassed.
                      </InformationOverlay.Content>
                    </InformationOverlay>
                  </Flex>
                }
              >
                <TextInput
                  name="session-id-filter"
                  placeholder="Filter by session ID"
                  value={selectedSessionId}
                  onChange={setSelectedSessionId}
                />
              </FilterBar.Item>
            </FilterBar>
            <Accordion
              size="condensed"
              triggerPosition="start"
              showDividers={false}
            >
              <Accordion.Section id="query-limits">
                <Accordion.SectionLabel>Query limits</Accordion.SectionLabel>
                <Accordion.SectionContent>
                  <Flex flexDirection="column" gap={12}>
                    <FormField>
                      <Label>scanLimitGBytes (GB)</Label>
                      <TextInput
                        name="scan-limit-gbytes"
                        value={queryLimitInputs.scanLimitGBytes}
                        onChange={(value) =>
                          setQueryLimitInputs((current) => ({
                            ...current,
                            scanLimitGBytes: value,
                          }))
                        }
                      />
                    </FormField>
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
                              <Select.Option
                                key={ratio}
                                value={String(ratio)}
                              >
                                1 in {formatSessionCount(ratio)}
                              </Select.Option>
                            ))}
                          </Select.Content>
                        </Select>
                      </FormField>
                    )}
                    {draftQueryLimits === null && (
                      <Paragraph>
                        Enter positive numbers for all query limits; the record
                        limit must be a whole number. Correct these values
                        before applying the next query.
                      </Paragraph>
                    )}
                  </Flex>
                </Accordion.SectionContent>
              </Accordion.Section>
            </Accordion>
            <Flex flexDirection="row" alignItems="center" gap={8}>
              <Paragraph>
                {hasSessionIdFilter
                  ? `Session ID: ${appliedSettings.selectedSessionId.trim()}`
                  : `Frontend: ${selectedFrontendLabel}`}{" "}
                | Timeframe: {timeframeLabel} | Sessions in top{" "}
                {appliedSettings.topPathLimit}:{" "}
                {formatSessionCount(journeyData.totalSessions)}
              </Paragraph>
              <InformationOverlay
                color="primary"
                aria-label={`About sessions in top ${appliedSettings.topPathLimit}`}
              >
                <InformationOverlay.Content>
                  This is the combined number of sessions assigned to the{" "}
                  {appliedSettings.topPathLimit} most frequent distinct
                  recorded journeys for the selected frontend and timeframe.
                  Each session counts once; journeys outside the top{" "}
                  {appliedSettings.topPathLimit} are excluded.
                  The record limit, step cap, and sampling can affect this
                  total.
                </InformationOverlay.Content>
              </InformationOverlay>
            </Flex>
            {dominantJourney && (
              <Flex flexDirection="row" alignItems="center" gap={8}>
                <Paragraph>
                  <strong>
                    Most common ({formatSessionCount(dominantJourney.sessions)}{" "}
                    {dominantJourney.sessions === 1 ? "session" : "sessions"}):
                  </strong>{" "}
                  {dominantJourney.steps.join(" -> ")}
                </Paragraph>
                <InformationOverlay
                  color="primary"
                  aria-label="How customer journeys are ranked"
                >
                  <InformationOverlay.Content>
                    Each returned session contributes one journey. Its events
                    are ordered by start time, then the consecutive-duplicate
                    and maximum-step settings are applied. Sessions with the
                    same ordered step names are grouped and counted. Journeys
                    are ranked by session count, and the ten most frequent are
                    shown. Ties use a deterministic step-path ordering. Query
                    limits and sampling can affect which sessions are counted.
                  </InformationOverlay.Content>
                </InformationOverlay>
              </Flex>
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
            {stopFetchError && (
              <div role="alert">
                <Paragraph>
                  Unable to stop data fetching: {stopFetchError}
                </Paragraph>
              </div>
            )}
            {fetchStopped && !isFetchingData && (
              <div role="status">
                <Paragraph>Data fetching stopped.</Paragraph>
              </div>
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
                  {shouldLoadJourneys
                    ? "Loading customer journeys..."
                    : "Loading frontends..."}
                </Paragraph>
              </Flex>
            ) : shouldLoadJourneys &&
              appliedDurationRangeError !== null ? (
              <Paragraph>
                Correct the duration range to load customer journeys.
              </Paragraph>
            ) : fetchStopped && shouldLoadJourneys && !sessionData ? (
              <Paragraph>
                Data fetching stopped before customer journeys were loaded.
              </Paragraph>
            ) : error ? (
              <EmptyState size="small">
                <EmptyState.Visual>
                  <EmptyState.VisualPreset
                    context="query"
                    type="something-wrong"
                  />
                </EmptyState.Visual>
                <EmptyState.Title>
                  {!hasSessionIdFilter && frontendError
                    ? "Unable to load frontends"
                    : "Unable to load customer journeys"}
                </EmptyState.Title>
                <EmptyState.Details>{error.message}</EmptyState.Details>
              </EmptyState>
            ) : !shouldLoadJourneys ? (
              <Paragraph>Select a frontend to load customer journeys.</Paragraph>
            ) : (
              <div
                role="region"
                aria-label="Customer journey Sankey chart"
                tabIndex={0}
                style={{
                  width: "100%",
                  overflowX: "auto",
                  overscrollBehaviorX: "contain",
                }}
              >
                <div
                  style={{
                    minWidth:
                      journeyData.edges.length > 0
                        ? journeyChartMinWidth
                        : "100%",
                  }}
                >
                  <SankeyChart
                    aria-label={`Top customer journeys for ${
                      hasSessionIdFilter
                        ? `session ${appliedSettings.selectedSessionId.trim()}`
                        : selectedFrontendLabel
                    }`}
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
                      {singleStepOnly ? (
                        <Flex
                          flexDirection="column"
                          alignItems="center"
                          justifyContent="center"
                          gap={12}
                          style={{ minHeight: 520, width: "100%" }}
                        >
                          <Paragraph>
                            <strong>Step 1</strong>
                          </Paragraph>
                          <Flex
                            flexDirection="column"
                            gap={8}
                            style={{ width: "100%", maxWidth: 576 }}
                          >
                            {journeyData.journeys.map(({ steps, sessions }) => (
                              <Flex
                                key={steps[0]}
                                flexDirection="row"
                                alignItems="center"
                                gap={12}
                              >
                                <div
                                  aria-hidden="true"
                                  style={{
                                    width: 14,
                                    height: 32,
                                    flexShrink: 0,
                                    borderRadius: 2,
                                    backgroundColor:
                                      "var(--dt-colors-theme-primary-70)",
                                  }}
                                />
                                <Paragraph>{steps[0]}</Paragraph>
                                <Paragraph>
                                  {formatSessionCount(sessions)}{" "}
                                  {sessions === 1 ? "session" : "sessions"} (
                                  {formatPercentage(
                                    getShareOfTotalSessions(
                                      sessions,
                                      journeyData.totalSessions,
                                    ),
                                  )}{" "}
                                  of total)
                                </Paragraph>
                              </Flex>
                            ))}
                          </Flex>
                        </Flex>
                      ) : (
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
                      )}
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
                </div>
              </div>
            )}
            {!singleStepOnly &&
              !isLoading &&
              !error &&
              journeyData.journeys.length > 0 && (
                <section aria-label="Journey path shares">
                  <Flex flexDirection="column" gap={8}>
                    <Heading level={3}>Journey path shares</Heading>
                    <Paragraph>
                      Percentages are relative to the sessions counted across
                      the displayed top {appliedSettings.topPathLimit} paths.
                    </Paragraph>
                    <Flex flexDirection="column" gap={4}>
                      {journeyData.journeys.map(({ steps, sessions }) => (
                        <div
                          key={JSON.stringify(steps)}
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            justifyContent: "space-between",
                            gap: 12,
                          }}
                        >
                          <Paragraph>{steps.join(" -> ")}</Paragraph>
                          <Paragraph>
                            {formatSessionCount(sessions)}{" "}
                            {sessions === 1 ? "session" : "sessions"} (
                            {formatPercentage(
                              getShareOfTotalSessions(
                                sessions,
                                journeyData.totalSessions,
                              ),
                            )}{" "}
                            of total)
                          </Paragraph>
                        </div>
                      ))}
                    </Flex>
                  </Flex>
                </section>
              )}
          </Flex>
        </main>
      </div>
    </Flex>
  );
};
