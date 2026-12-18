// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

interface ScenarioTextFields {
  title: string;
  details: string | null;
  preconditions: string | null;
  testData: string | null;
  steps: { action: string; expectedResult: string | null }[];
}

export const scenarioProjectionVersion = 1;

export function renderScenarioStructuredText(
  scenario: ScenarioTextFields,
): string {
  const sections = [
    ["Title", scenario.title],
    ["Details", scenario.details],
    ["Preconditions", scenario.preconditions],
    ["Test data", scenario.testData],
  ].flatMap(([label, value]) => (value?.trim() ? [`${label}: ${value}`] : []));

  for (const [index, step] of scenario.steps.entries()) {
    const lines = [
      step.action.trim() ? `Action: ${step.action}` : "",
      step.expectedResult?.trim()
        ? `Expected result: ${step.expectedResult}`
        : "",
    ].filter(Boolean);
    if (lines.length) sections.push([`Step ${index + 1}`, ...lines].join("\n"));
  }
  return sections.join("\n\n");
}
