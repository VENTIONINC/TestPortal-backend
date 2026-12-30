// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { renderScenarioStructuredText } from "@/models/scenarioStructuredText";

it("preserves authored values and pairs ordered actions and expected results", () => {
  const scenario = {
    title: "Retry checkout",
    details: '  Error: "Access denied"\r\nERR_002  ',
    preconditions: "   ",
    testData: "Card 42",
    priority: "high",
    relatedIssueUrl: "https://example.test/secret",
    steps: [
      { action: "Submit checkout", expectedResult: "ERR_002" },
      { action: "Retry", expectedResult: null },
      { action: "Complete", expectedResult: "Receipt appears" },
    ],
  };
  expect(renderScenarioStructuredText(scenario)).toBe(
    [
      "Title: Retry checkout",
      'Details:   Error: "Access denied"\r\nERR_002  ',
      "Test data: Card 42",
      "Step 1\nAction: Submit checkout\nExpected result: ERR_002",
      "Step 2\nAction: Retry",
      "Step 3\nAction: Complete\nExpected result: Receipt appears",
    ].join("\n\n"),
  );
});
