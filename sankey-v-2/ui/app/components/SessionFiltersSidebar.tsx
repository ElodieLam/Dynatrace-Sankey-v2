import React from "react";

import { Button } from "@dynatrace/strato-components/buttons";
import { Accordion } from "@dynatrace/strato-components/content";
import {
  Checkbox,
  FormField,
  Label,
  SearchInput,
  TextInput,
} from "@dynatrace/strato-components/forms";
import { Flex } from "@dynatrace/strato-components/layouts";
import { PlayIcon } from "@dynatrace/strato-icons";
import {
  errorStates,
  experienceScoreBands,
  type ErrorState,
  type ExperienceScoreBand,
  type SessionFacetFilters,
} from "../utils/sessionFacetFilters";

const scoreBandPresentation: Record<
  ExperienceScoreBand,
  { label: string; color: string }
> = {
  excellent: {
    label: "Excellent",
    color: "var(--dt-colors-theme-success-70)",
  },
  good: { label: "Good", color: "var(--dt-colors-theme-success-80)" },
  fair: { label: "Fair", color: "var(--dt-colors-theme-warning-70)" },
  poor: { label: "Poor", color: "var(--dt-colors-text-warning-default)" },
  unacceptable: {
    label: "Unacceptable",
    color: "var(--dt-colors-theme-critical-70)",
  },
};

type SessionFiltersSidebarProps = {
  value: SessionFacetFilters;
  onChange: (value: SessionFacetFilters) => void;
  durationRangeError: string | null;
  onApply: () => void;
  isLoading: boolean;
  showApply: boolean;
};

const experienceScoreBandOptions = experienceScoreBands.map((value) => ({
  value,
  ...scoreBandPresentation[value],
}));
const errorOptions: { value: ErrorState; label: string }[] = errorStates.map(
  (value) => ({
    value,
    label: value === "withErrors" ? "With Errors" : "Without Errors",
  }),
);

const toggleValue = <T extends string>(selected: T[], value: T): T[] =>
  selected.includes(value)
    ? selected.filter((item) => item !== value)
    : [...selected, value];

export const SessionFiltersSidebar = ({
  value,
  onChange,
  durationRangeError,
  onApply,
  isLoading,
  showApply,
}: SessionFiltersSidebarProps) => {
  const [search, setSearch] = React.useState("");
  const normalizedSearch = search.trim().toLowerCase();
  const matchesSearch = (text: string) =>
    text.toLowerCase().includes(normalizedSearch);
  const scoreGroupMatches = matchesSearch("Experience Score Band");
  const errorGroupMatches = matchesSearch("Has Errors");
  const durationGroupMatches =
    matchesSearch("Duration") || matchesSearch("Min") || matchesSearch("Max");
  const visibleScoreOptions = experienceScoreBandOptions.filter(
    ({ label }) => scoreGroupMatches || matchesSearch(label),
  );
  const visibleErrorOptions = errorOptions.filter(
    ({ label }) => errorGroupMatches || matchesSearch(label),
  );
  const showScoreGroup =
    normalizedSearch.length === 0 ||
    scoreGroupMatches ||
    visibleScoreOptions.length > 0;
  const showErrorGroup =
    normalizedSearch.length === 0 ||
    errorGroupMatches ||
    visibleErrorOptions.length > 0;
  const showDurationGroup =
    normalizedSearch.length === 0 || durationGroupMatches;

  return (
    <Flex
      flexDirection="column"
      gap={4}
      style={{ flex: 1, minHeight: 0 }}
    >
      <SearchInput
        name="session-facet-search"
        aria-label="Search facets"
        placeholder="Search facets"
        value={search}
        onChange={setSearch}
      />
      <Accordion
        defaultExpanded={[
          "experience-score-band",
          "has-errors",
          "session-duration",
        ]}
        multiple
        size="condensed"
        triggerPosition="start"
        showDividers={false}
      >
        {showScoreGroup && (
          <Accordion.Section id="experience-score-band">
            <Accordion.SectionLabel>
              Experience Score Band
            </Accordion.SectionLabel>
            <Accordion.SectionContent>
              <Flex
                flexDirection="column"
                gap={4}
                style={{ paddingInlineStart: 8 }}
              >
                {visibleScoreOptions.map(({ value: band, label, color }) => (
                  <Checkbox
                    key={band}
                    name={`experience-score-band-${band}`}
                    value={value.experienceScoreBands.includes(band)}
                    onChange={() =>
                      onChange({
                        ...value,
                        experienceScoreBands: toggleValue(
                          value.experienceScoreBands,
                          band,
                        ),
                      })
                    }
                  >
                    <Flex alignItems="center" gap={8}>
                      <span
                        aria-hidden="true"
                        style={{
                          width: 10,
                          height: 10,
                          flexShrink: 0,
                          borderRadius: "50%",
                          backgroundColor: color,
                        }}
                      />
                      {label}
                    </Flex>
                  </Checkbox>
                ))}
              </Flex>
            </Accordion.SectionContent>
          </Accordion.Section>
        )}
        {showErrorGroup && (
          <Accordion.Section id="has-errors">
            <Accordion.SectionLabel>Has Errors</Accordion.SectionLabel>
            <Accordion.SectionContent>
              <Flex
                flexDirection="column"
                gap={4}
                style={{ paddingInlineStart: 8 }}
              >
                {visibleErrorOptions.map(({ value: errorState, label }) => (
                  <Checkbox
                    key={errorState}
                    name={`session-errors-${errorState}`}
                    value={value.errorStates.includes(errorState)}
                    onChange={() =>
                      onChange({
                        ...value,
                        errorStates: toggleValue(value.errorStates, errorState),
                      })
                    }
                  >
                    {label}
                  </Checkbox>
                ))}
              </Flex>
            </Accordion.SectionContent>
          </Accordion.Section>
        )}
        {showDurationGroup && (
          <Accordion.Section id="session-duration">
            <Accordion.SectionLabel>Duration</Accordion.SectionLabel>
            <Accordion.SectionContent>
              <Flex flexDirection="column" gap={8}>
                <Flex flexDirection="row" gap={8}>
                  <div style={{ flex: "1 1 0", minWidth: 0 }}>
                    <FormField>
                      <Label>Min</Label>
                      <TextInput
                        name="session-duration-min"
                        value={value.durationRange.min}
                        placeholder="e.g. 0s"
                        onChange={(min) =>
                          onChange({
                            ...value,
                            durationRange: { ...value.durationRange, min },
                          })
                        }
                      />
                    </FormField>
                  </div>
                  <div style={{ flex: "1 1 0", minWidth: 0 }}>
                    <FormField>
                      <Label>Max</Label>
                      <TextInput
                        name="session-duration-max"
                        value={value.durationRange.max}
                        placeholder="e.g. 1000h"
                        onChange={(max) =>
                          onChange({
                            ...value,
                            durationRange: { ...value.durationRange, max },
                          })
                        }
                      />
                    </FormField>
                  </div>
                </Flex>
                <div>Leave both fields blank to skip duration filtering.</div>
                {durationRangeError && (
                  <div role="alert">{durationRangeError}</div>
                )}
              </Flex>
            </Accordion.SectionContent>
          </Accordion.Section>
        )}
      </Accordion>
      {showApply && (
        <div
          style={{
            marginTop: "auto",
            padding: 12,
            border: "1px solid var(--dt-colors-border-neutral-default)",
            borderRadius: 8,
          }}
        >
          <Button
            color="primary"
            variant="accent"
            width="full"
            loading={isLoading}
            onClick={onApply}
          >
            <Button.Prefix>
              <PlayIcon />
            </Button.Prefix>
            <Button.Label>
              <Flex alignItems="center" justifyContent="center" gap={12}>
                <span>Apply</span>
                <kbd style={{ fontSize: "0.75em" }}>Ctrl+Enter</kbd>
              </Flex>
            </Button.Label>
          </Button>
        </div>
      )}
    </Flex>
  );
};
