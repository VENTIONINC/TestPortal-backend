// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { isExpectedDomainError } from "@/lib/domainErrors";
import { OrganizationError } from "@/models/testScenarioOrganizationErrors";
import { UserServiceError } from "@/services/userService";
import {
  ManualTestRunConflictError,
  ManualTestRunNotFoundError,
  ManualTestRunRemovalConfirmationError,
  ManualTestRunValidationError,
} from "@/types/manualTestRuns";
import {
  TestScenarioConflictError,
  TestScenarioNotFoundError,
  TestScenarioValidationError,
} from "@/types/testScenarios";

describe("isExpectedDomainError", () => {
  it.each([
    new OrganizationError("Tag not found", 404),
    new UserServiceError("User is blocked", 403),
    new TestScenarioValidationError("Invalid selection"),
    new TestScenarioNotFoundError("Scenario not found"),
    new TestScenarioConflictError(),
    new ManualTestRunValidationError("Invalid run"),
    new ManualTestRunNotFoundError("Run not found"),
    new ManualTestRunConflictError("Run is complete"),
    new ManualTestRunRemovalConfirmationError({
      passed: 1,
      failed: 0,
      blocked: 0,
      skipped: 0,
    }),
  ])("recognizes %s", (error) => {
    expect(isExpectedDomainError(error)).toBe(true);
  });

  it.each([
    new Error("Internal query details"),
    new TypeError("Unexpected input"),
    null,
    undefined,
    "Internal failure",
    { name: "OrganizationError", message: "Internal failure", status: 400 },
    Object.assign(new Error("Internal failure"), {
      code: "MANUAL_TEST_RUN_VALIDATION_ERROR",
    }),
  ])("rejects unexpected thrown values: %s", (error) => {
    expect(isExpectedDomainError(error)).toBe(false);
  });
});
