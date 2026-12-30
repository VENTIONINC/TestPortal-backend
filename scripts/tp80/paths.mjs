// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

export const ids = [
  "testportal-list-test-suite-scenarios",
  "testportal-list-test-scenario-manual-runs",
  "testportal-get-manual-test-run",
];

export function validPath(mode, evidence) {
  const { directReads, programs, reads } = evidence;
  return mode === "direct"
    ? directReads > 0 && programs === 0 && reads === 0
    : mode === "server" && directReads === 0 && programs > 0 && reads > 0;
}
