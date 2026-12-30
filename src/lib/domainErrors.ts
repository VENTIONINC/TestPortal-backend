// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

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

/** Identifies known domain errors whose messages are safe for clients. */
export function isExpectedDomainError(error: unknown): error is Error {
  return (
    error instanceof OrganizationError ||
    error instanceof UserServiceError ||
    error instanceof TestScenarioValidationError ||
    error instanceof TestScenarioNotFoundError ||
    error instanceof TestScenarioConflictError ||
    error instanceof ManualTestRunValidationError ||
    error instanceof ManualTestRunNotFoundError ||
    error instanceof ManualTestRunConflictError ||
    error instanceof ManualTestRunRemovalConfirmationError
  );
}
