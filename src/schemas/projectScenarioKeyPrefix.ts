// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";

export const projectScenarioKeyPrefixInput = z
  .string()
  .regex(/^[A-Za-z]{1,5}$/);
export const projectScenarioKeyPrefix = z.string().regex(/^[A-Z]{1,5}$/);
