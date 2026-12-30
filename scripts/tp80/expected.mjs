// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { key } from "./fixture.mjs";

// Fixture expectations independent of the action handlers.
export const summary = {
  total: 12,
  passed: 7,
  failed: 3,
  missing: 2,
  failures: [3, 6, 9].map((n) => ({
    key: "TMS-" + n,
    link: "/manual-test-runs/" + key(32),
  })),
};
export const recovered = [1, 2, 4, 5, 7, 8, 10].map((n) => "TMS-" + n);
