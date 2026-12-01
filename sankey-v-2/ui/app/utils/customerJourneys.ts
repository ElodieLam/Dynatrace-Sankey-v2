export type JourneyStepRecord = {
  start_time: string | number;
  step_name: string;
  step_type_field?: "navigation.type" | "interaction.type" | null;
  step_type?: string | null;
  step_action_instance_id?: string | null;
};

export type JourneyEventType = {
  field: "navigation.type" | "interaction.type";
  value: string;
};

export type JourneySessionRecord = {
  frontend: string;
  frontend_id: string;
  session_id: string;
  steps: JourneyStepRecord[];
  total_steps: number;
};

export type CustomerJourney = {
  steps: string[];
  eventTypesByStep: JourneyEventType[][];
  userActionInstanceIdsByStep: string[][];
  sessions: number;
};

export type JourneyNode = {
  id: string;
  label: string;
  position: number;
  column: string;
};

export type JourneyEdge = {
  source: string;
  target: string;
  value: number;
  sessionsReachedSource: number;
  shareOfSource: number;
  eventTypes: JourneyEventType[];
  userActionInstanceIds: string[];
};

export type CustomerJourneyChartData = {
  edges: JourneyEdge[];
  nodes: JourneyNode[];
  journeys: CustomerJourney[];
  columnLabels: Record<string, string>;
  totalSessions: number;
};

export type JourneyTransformOptions = {
  maxSteps: number;
  collapseConsecutiveDuplicates: boolean;
  maxJourneys?: number;
};

const topJourneysLimit = 10;

const timestampValue = (value: string | number) =>
  typeof value === "number" ? value : Date.parse(value);

const comparePaths = (left: string[], right: string[]) => {
  const leftKey = JSON.stringify(left);
  const rightKey = JSON.stringify(right);
  return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
};

const nodeId = (position: number, label: string) => `${position}:${label}`;

const edgeId = (source: string, target: string) => `${source}\u0000${target}`;

const getEventType = ({
  step_type_field,
  step_type,
}: JourneyStepRecord): JourneyEventType | undefined => {
  if (
    (step_type_field === "navigation.type" ||
      step_type_field === "interaction.type") &&
    typeof step_type === "string" &&
    step_type.length > 0
  ) {
    return { field: step_type_field, value: step_type };
  }
};

const addEventType = (
  eventTypes: JourneyEventType[],
  eventType: JourneyEventType,
) => {
  if (
    !eventTypes.some(
      ({ field, value }) =>
        field === eventType.field && value === eventType.value,
    )
  ) {
    eventTypes.push(eventType);
  }
};

const getUserActionInstanceId = ({
  step_action_instance_id,
}: JourneyStepRecord) =>
  typeof step_action_instance_id === "string" &&
  step_action_instance_id.length > 0
    ? step_action_instance_id
    : undefined;

const addUserActionInstanceId = (instanceIds: string[], instanceId: string) => {
  if (!instanceIds.includes(instanceId)) instanceIds.push(instanceId);
};

export const transformCustomerJourneys = (
  sessionRecords: JourneySessionRecord[],
  {
    maxSteps,
    collapseConsecutiveDuplicates,
    maxJourneys = topJourneysLimit,
  }: JourneyTransformOptions,
): CustomerJourneyChartData => {
  if (!Number.isInteger(maxSteps) || maxSteps < 1) {
    throw new RangeError("maxSteps must be a positive integer.");
  }
  if (!Number.isInteger(maxJourneys) || maxJourneys < 1) {
    throw new RangeError("maxJourneys must be a positive integer.");
  }

  const journeyCounts = new Map<string, CustomerJourney>();

  sessionRecords.forEach(({ steps }) => {
    const chronologicalSteps = steps
      .map((step, index) => ({
        index,
        label: step.step_name,
        eventType: getEventType(step),
        userActionInstanceId: getUserActionInstanceId(step),
        timestamp: timestampValue(step.start_time),
      }))
      .sort((left, right) => {
        const timeDifference = left.timestamp - right.timestamp;
        return Number.isNaN(timeDifference) || timeDifference === 0
          ? left.index - right.index
          : timeDifference;
      })
      .filter(({ label }) => label.length > 0);

    const distinctConsecutiveSteps = collapseConsecutiveDuplicates
      ? chronologicalSteps.filter(
          (step, index) =>
            index === 0 || step.label !== chronologicalSteps[index - 1].label,
        )
      : chronologicalSteps;
    const pathSteps = distinctConsecutiveSteps.slice(0, maxSteps);
    const path = pathSteps.map(({ label }) => label);
    if (path.length === 0) return;

    const key = JSON.stringify(path);
    const existing = journeyCounts.get(key);
    if (existing) {
      existing.sessions += 1;
      pathSteps.forEach(({ eventType, userActionInstanceId }, index) => {
        if (eventType) addEventType(existing.eventTypesByStep[index], eventType);
        if (userActionInstanceId) {
          addUserActionInstanceId(
            existing.userActionInstanceIdsByStep[index],
            userActionInstanceId,
          );
        }
      });
    } else {
      journeyCounts.set(key, {
        steps: path,
        eventTypesByStep: pathSteps.map(({ eventType }) =>
          eventType ? [eventType] : [],
        ),
        userActionInstanceIdsByStep: pathSteps.map(
          ({ userActionInstanceId }) =>
            userActionInstanceId ? [userActionInstanceId] : [],
        ),
        sessions: 1,
      });
    }
  });

  const journeys = [...journeyCounts.values()]
    .sort(
      (left, right) =>
        right.sessions - left.sessions || comparePaths(left.steps, right.steps),
    )
    .slice(0, maxJourneys);
  const nodesById = new Map<string, JourneyNode>();
  const edgesById = new Map<string, JourneyEdge>();
  const sessionsReachedByNode = new Map<string, number>();

  journeys.forEach(
    ({ steps, eventTypesByStep, userActionInstanceIdsByStep, sessions }) => {
      steps.forEach((label, index) => {
        const currentId = nodeId(index + 1, label);
        nodesById.set(currentId, {
          id: currentId,
          label,
          position: index + 1,
          column: `step-${index + 1}`,
        });
        sessionsReachedByNode.set(
          currentId,
          (sessionsReachedByNode.get(currentId) ?? 0) + sessions,
        );

        if (index === 0) return;

        const source = nodeId(index, steps[index - 1]);
        const id = edgeId(source, currentId);
        const existing = edgesById.get(id);
        if (existing) {
          existing.value += sessions;
          eventTypesByStep[index].forEach((eventType) =>
            addEventType(existing.eventTypes, eventType),
          );
          userActionInstanceIdsByStep[index - 1].forEach((instanceId) =>
            addUserActionInstanceId(existing.userActionInstanceIds, instanceId),
          );
        } else {
          edgesById.set(id, {
            source,
            target: currentId,
            value: sessions,
            sessionsReachedSource: 0,
            shareOfSource: 0,
            eventTypes: [...eventTypesByStep[index]],
            userActionInstanceIds: [...userActionInstanceIdsByStep[index - 1]],
          });
        }
      });
    },
  );

  const edges = [...edgesById.values()].map((edge) => {
    const sessionsReachedSource =
      sessionsReachedByNode.get(edge.source) ?? 0;

    return {
      ...edge,
      sessionsReachedSource,
      shareOfSource:
        sessionsReachedSource === 0 ? 0 : edge.value / sessionsReachedSource,
    };
  });
  const nodes = [...nodesById.values()].sort(
    (left, right) =>
      left.position - right.position || comparePaths([left.label], [right.label]),
  );
  const lastPosition = nodes.at(-1)?.position ?? 0;
  const columnLabels = Object.fromEntries(
    Array.from({ length: lastPosition }, (_, index) => [
      `step-${index + 1}`,
      `Step ${index + 1}`,
    ]),
  );

  return {
    edges,
    nodes,
    journeys,
    columnLabels,
    totalSessions: journeys.reduce((total, journey) => total + journey.sessions, 0),
  };
};

export const isSingleStepJourneySet = ({
  edges,
  journeys,
}: CustomerJourneyChartData) =>
  edges.length === 0 &&
  journeys.length > 0 &&
  journeys.every(({ steps }) => steps.length === 1);
