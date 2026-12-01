import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildSessionFacetFilter } from "./sessionFacetFilters";

describe("buildSessionFacetFilter", () => {
  it("combines selected values with OR within each group and AND across groups", () => {
    assert.equal(
      buildSessionFacetFilter({
        experienceScoreBands: ["poor", "fair"],
        errorStates: ["withErrors"],
      }),
      '| filter (experience.score.band == "poor" or experience.score.band == "fair") and (error.count > 0 or error.has_crash == true)\n',
    );
  });

  it("leaves a group unfiltered when all its values are selected", () => {
    assert.equal(
      buildSessionFacetFilter({
        experienceScoreBands: [],
        errorStates: ["withErrors", "withoutErrors"],
      }),
      "",
    );
  });

  it("applies the inverse error predicate for Without Errors", () => {
    assert.equal(
      buildSessionFacetFilter({
        experienceScoreBands: [],
        errorStates: ["withoutErrors"],
      }),
      "| filter (coalesce(error.count, 0) <= 0 and coalesce(error.has_crash, false) == false)\n",
    );
  });
});
