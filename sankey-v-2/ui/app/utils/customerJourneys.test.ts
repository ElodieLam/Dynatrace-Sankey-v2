import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  isSingleStepJourneySet,
  transformCustomerJourneys,
  type JourneySessionRecord,
} from "./customerJourneys";

const session = (sessionId: string, steps: string[]): JourneySessionRecord => ({
  frontend: "Storefront",
  frontend_id: "APPLICATION-1",
  session_id: sessionId,
  steps: steps.map((step_name, index) => ({
    start_time: index + 1,
    step_name,
  })),
  total_steps: steps.length,
});

describe("transformCustomerJourneys", () => {
  it("keeps loops acyclic by assigning node IDs to each step position", () => {
    const result = transformCustomerJourneys(
      [session("session-1", ["/home", "/vehicle", "/results", "/vehicle", "/manual"])],
      { maxSteps: 8, collapseConsecutiveDuplicates: false },
    );

    assert.deepEqual(
      result.nodes.map(({ id, label }) => ({ id, label })),
      [
        { id: "1:/home", label: "/home" },
        { id: "2:/vehicle", label: "/vehicle" },
        { id: "3:/results", label: "/results" },
        { id: "4:/vehicle", label: "/vehicle" },
        { id: "5:/manual", label: "/manual" },
      ],
    );
    assert.ok(
      result.edges.every(
        ({ source, target }) =>
          Number(target.split(":")[0]) === Number(source.split(":")[0]) + 1,
      ),
    );
  });

  it("aggregates shared transitions and computes the source continuation share", () => {
    const result = transformCustomerJourneys(
      [
        session("session-1", ["/home", "/search", "/manual"]),
        session("session-2", ["/home", "/search", "/manual"]),
        session("session-3", ["/home", "/search", "/contact"]),
      ],
      { maxSteps: 8, collapseConsecutiveDuplicates: false },
    );
    const sharedEdge = result.edges.find(
      ({ source, target }) => source === "1:/home" && target === "2:/search",
    );

    assert.equal(result.journeys.length, 2);
    assert.equal(result.totalSessions, 3);
    assert.equal(sharedEdge?.value, 3);
    assert.equal(sharedEdge?.sessionsReachedSource, 3);
    assert.equal(sharedEdge?.shareOfSource, 1);
  });

  it("limits the results to the requested number of top journeys", () => {
    const result = transformCustomerJourneys(
      [
        session("session-1", ["/home"]),
        session("session-2", ["/search"]),
        session("session-3", ["/contact"]),
      ],
      {
        maxSteps: 8,
        collapseConsecutiveDuplicates: false,
        maxJourneys: 2,
      },
    );

    assert.deepEqual(
      result.journeys.map(({ steps }) => steps),
      [["/contact"], ["/home"]],
    );
    assert.equal(result.totalSessions, 2);
  });

  it("identifies datasets containing only one-step journeys", () => {
    const options = { maxSteps: 8, collapseConsecutiveDuplicates: false };
    const oneStepJourneys = transformCustomerJourneys(
      [session("session-1", ["/home"]), session("session-2", ["/search"])],
      options,
    );
    const emptyJourneys = transformCustomerJourneys([], options);
    const multiStepJourneys = transformCustomerJourneys(
      [session("session-3", ["/home", "/search"])],
      options,
    );

    assert.equal(isSingleStepJourneySet(oneStepJourneys), true);
    assert.equal(isSingleStepJourneySet(emptyJourneys), false);
    assert.equal(isSingleStepJourneySet(multiStepJourneys), false);
  });

  it("preserves consecutive duplicates unless the collapse option is enabled", () => {
    const rows = [session("session-1", ["/home", "/home", "click", "click"])];
    const kept = transformCustomerJourneys(rows, {
      maxSteps: 8,
      collapseConsecutiveDuplicates: false,
    });
    const collapsed = transformCustomerJourneys(rows, {
      maxSteps: 8,
      collapseConsecutiveDuplicates: true,
    });

    assert.deepEqual(kept.journeys[0].steps, [
      "/home",
      "/home",
      "click",
      "click",
    ]);
    assert.deepEqual(collapsed.journeys[0].steps, ["/home", "click"]);
  });

  it("sorts recorded steps by start time before applying the configured cap", () => {
    const unsortedSession: JourneySessionRecord = {
      ...session("session-1", []),
      steps: [
        { start_time: 3, step_name: "/results" },
        { start_time: 1, step_name: "/home" },
        { start_time: 2, step_name: "/search" },
      ],
      total_steps: 3,
    };
    const result = transformCustomerJourneys([unsortedSession], {
      maxSteps: 2,
      collapseConsecutiveDuplicates: false,
    });

    assert.deepEqual(result.journeys[0].steps, ["/home", "/search"]);
  });

  it("associates edge event types with the destination step and aggregates types", () => {
    const rows: JourneySessionRecord[] = [
      {
        ...session("session-1", ["/home", "/details"]),
        steps: [
          {
            start_time: 1,
            step_name: "/home",
            step_type_field: "navigation.type",
            step_type: "load",
          },
          {
            start_time: 2,
            step_name: "/details",
            step_type_field: "navigation.type",
            step_type: "push",
          },
        ],
      },
      {
        ...session("session-2", ["/home", "/details"]),
        steps: [
          {
            start_time: 1,
            step_name: "/home",
            step_type_field: "navigation.type",
            step_type: "load",
          },
          {
            start_time: 2,
            step_name: "/details",
            step_type_field: "navigation.type",
            step_type: "replace",
          },
        ],
      },
    ];

    const result = transformCustomerJourneys(rows, {
      maxSteps: 8,
      collapseConsecutiveDuplicates: false,
    });

    assert.deepEqual(result.edges[0].eventTypes, [
      { field: "navigation.type", value: "push" },
      { field: "navigation.type", value: "replace" },
    ]);
  });

  it("prefixes click interaction steps with Click on", () => {
    const clickSession: JourneySessionRecord = {
      ...session("session-1", []),
      steps: [
        {
          start_time: 1,
          step_name: "/home",
          step_type_field: "navigation.type",
          step_type: "load",
        },
        {
          start_time: 2,
          step_name: "Buy now",
          step_type_field: "interaction.name",
          step_type: "click",
          step_view_name: "Product",
        },
        {
          start_time: 3,
          step_name: "Continue",
          step_type_field: "interaction.name",
          step_type: "change",
        },
      ],
      total_steps: 3,
    };
    const result = transformCustomerJourneys([clickSession], {
      maxSteps: 8,
      collapseConsecutiveDuplicates: false,
    });

    assert.deepEqual(result.journeys[0].steps, [
      "/home",
      "Click on Buy now",
      "Continue",
    ]);
    assert.deepEqual(result.edges[0].eventTypes, [
      { field: "interaction.name", value: "click" },
    ]);
    assert.deepEqual(result.edges[0].clickViewNames, ["Product"]);
  });

  it("does not add Click on twice to an already-prefixed click step", () => {
    const result = transformCustomerJourneys(
      [
        {
          ...session("session-1", []),
          steps: [
            {
              start_time: 1,
              step_name: "Click on Buy now",
              step_type_field: "interaction.name",
              step_type: "click",
            },
          ],
          total_steps: 1,
        },
      ],
      { maxSteps: 8, collapseConsecutiveDuplicates: false },
    );

    assert.deepEqual(result.journeys[0].steps, ["Click on Buy now"]);
  });

  it("associates user action instance IDs with source edges", () => {
    const rows: JourneySessionRecord[] = [
      {
        ...session("session-1", ["/home", "/details"]),
        steps: [
          {
            start_time: 1,
            step_name: "/home",
            step_action_instance_id: "source-action-1",
          },
          {
            start_time: 2,
            step_name: "/details",
            step_action_instance_id: "destination-action-1",
          },
        ],
      },
      {
        ...session("session-2", ["/home", "/details"]),
        steps: [
          {
            start_time: 1,
            step_name: "/home",
            step_action_instance_id: "source-action-2",
          },
          {
            start_time: 2,
            step_name: "/details",
            step_action_instance_id: "destination-action-2",
          },
        ],
      },
    ];

    const result = transformCustomerJourneys(rows, {
      maxSteps: 8,
      collapseConsecutiveDuplicates: false,
    });

    assert.deepEqual(result.edges[0].userActionInstanceIds, [
      "source-action-1",
      "source-action-2",
    ]);
  });
});
