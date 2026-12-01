import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildSessionFacetFilter,
  defaultSessionDurationRange,
  getDurationRangeError,
} from "./sessionFacetFilters";

const noFacetSelections = {
  experienceScoreBands: [],
  errorStates: [],
  durationRange: defaultSessionDurationRange,
};

describe("buildSessionFacetFilter", () => {
  it("combines selected values with OR within each group and AND across groups", () => {
    assert.equal(
      buildSessionFacetFilter({
        ...noFacetSelections,
        experienceScoreBands: ["poor", "fair"],
        errorStates: ["withErrors"],
      }),
      '| filter (duration >= 0s and duration <= 1000h) and (experience.score.band == "poor" or experience.score.band == "fair") and (error.count > 0 or error.has_crash == true)\n',
    );
  });

  it("leaves a group unfiltered when all its values are selected", () => {
    assert.equal(
      buildSessionFacetFilter({
        ...noFacetSelections,
        experienceScoreBands: [],
        errorStates: ["withErrors", "withoutErrors"],
      }),
      "| filter (duration >= 0s and duration <= 1000h)\n",
    );
  });

  it("applies the inverse error predicate for Without Errors", () => {
    assert.equal(
      buildSessionFacetFilter({
        ...noFacetSelections,
        experienceScoreBands: [],
        errorStates: ["withoutErrors"],
      }),
      "| filter (duration >= 0s and duration <= 1000h) and (coalesce(error.count, 0) <= 0 and coalesce(error.has_crash, false) == false)\n",
    );
  });

  it("uses the configured duration range in the session predicate", () => {
    assert.equal(
      buildSessionFacetFilter({
        ...noFacetSelections,
        durationRange: { min: "30s", max: "2h" },
      }),
      "| filter (duration >= 30s and duration <= 2h)\n",
    );
  });

  it("omits all sidebar predicates when a session ID is active", () => {
    assert.equal(
      buildSessionFacetFilter(
        {
          ...noFacetSelections,
          experienceScoreBands: ["poor"],
          errorStates: ["withErrors"],
        },
        true,
      ),
      "",
    );
  });
});

describe("getDurationRangeError", () => {
  it("rejects malformed or reversed duration ranges", () => {
    assert.notEqual(getDurationRangeError({ min: "10", max: "2h" }), null);
    assert.equal(getDurationRangeError({ min: "2h", max: "30m" }), "Minimum duration must not exceed maximum duration.");
    assert.equal(getDurationRangeError(defaultSessionDurationRange), null);
  });
});
