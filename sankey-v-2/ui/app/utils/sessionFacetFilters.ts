export const experienceScoreBands = [
  "excellent",
  "good",
  "fair",
  "poor",
  "unacceptable",
] as const;

export const errorStates = ["withErrors", "withoutErrors"] as const;

export type ExperienceScoreBand = (typeof experienceScoreBands)[number];
export type ErrorState = (typeof errorStates)[number];

export type SessionFacetFilters = {
  experienceScoreBands: ExperienceScoreBand[];
  errorStates: ErrorState[];
};

export const buildSessionFacetFilter = ({
  experienceScoreBands,
  errorStates,
}: SessionFacetFilters) => {
  const filters: string[] = [];

  if (experienceScoreBands.length > 0) {
    filters.push(
      `(${experienceScoreBands
        .map((band) => `experience.score.band == "${band}"`)
        .join(" or ")})`,
    );
  }

  if (errorStates.length === 1) {
    filters.push(
      errorStates[0] === "withErrors"
        ? "(error.count > 0 or error.has_crash == true)"
        : "(coalesce(error.count, 0) <= 0 and coalesce(error.has_crash, false) == false)",
    );
  }

  return filters.length > 0 ? `| filter ${filters.join(" and ")}\n` : "";
};
