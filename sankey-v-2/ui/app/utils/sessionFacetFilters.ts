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

export type SessionDurationRange = {
  min: string;
  max: string;
};

export const defaultSessionDurationRange: SessionDurationRange = {
  min: "",
  max: "",
};

export type SessionFacetFilters = {
  experienceScoreBands: ExperienceScoreBand[];
  errorStates: ErrorState[];
  durationRange: SessionDurationRange;
};

const durationUnitSeconds: Record<string, number> = {
  ns: 1e-9,
  ms: 1e-3,
  s: 1,
  m: 60,
  h: 3600,
  d: 86400,
  w: 604800,
};

const durationToSeconds = (value: string) => {
  const match = value.trim().match(/^(\d+(?:\.\d+)?)(ns|ms|s|m|h|d|w)$/);
  if (!match) return null;

  const seconds = Number(match[1]) * durationUnitSeconds[match[2]];
  return Number.isFinite(seconds) ? seconds : null;
};

export const getDurationRangeError = ({
  min,
  max,
}: SessionDurationRange): string | null => {
  const minimum = min.trim();
  const maximum = max.trim();
  if (!minimum && !maximum) return null;
  if (!minimum || !maximum) {
    return "Enter both duration bounds, or leave both blank.";
  }

  const minimumSeconds = durationToSeconds(min);
  const maximumSeconds = durationToSeconds(max);

  if (minimumSeconds === null || maximumSeconds === null) {
    return "Enter durations using ns, ms, s, m, h, d, or w (for example, 10s).";
  }
  if (minimumSeconds > maximumSeconds) {
    return "Minimum duration must not exceed maximum duration.";
  }
  return null;
};

export const buildSessionFacetFilter = ({
  experienceScoreBands,
  errorStates,
  durationRange,
}: SessionFacetFilters, sessionIdFilterActive = false) => {
  if (sessionIdFilterActive) return "";

  const filters: string[] = [];

  if (
    (durationRange.min.trim() || durationRange.max.trim()) &&
    getDurationRangeError(durationRange) === null
  ) {
    filters.push(
      `(duration >= ${durationRange.min.trim()} and duration <= ${durationRange.max.trim()})`,
    );
  }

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
