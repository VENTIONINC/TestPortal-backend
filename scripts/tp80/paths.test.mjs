// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import test from "node:test";
import assert from "node:assert/strict";
import { validPath } from "./paths.mjs";
test("credit direct reads only in direct sessions", () => {
  const direct = { directReads: 1, programs: 0, reads: 0 };
  assert.equal(validPath("direct", direct), true);
  assert.equal(validPath("direct", { ...direct, reads: 1 }), false);
  assert.equal(validPath("direct", { ...direct, programs: 1 }), false);
  assert.equal(validPath("direct", { ...direct, directReads: 0 }), false);
});
test("direct fallback, empty programs and failed programs cannot earn program credit", () => {
  const mode = "server";
  for (const [directReads, programs, reads] of [
    [1, 0, 0],
    [1, 1, 1],
    [0, 1, 0],
    [0, 0, 1],
  ]) {
    assert.equal(validPath(mode, { directReads, programs, reads }), false);
  }
  assert.equal(
    validPath(mode, { directReads: 0, programs: 1, reads: 1 }),
    true,
  );
});
