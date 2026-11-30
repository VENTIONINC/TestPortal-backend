// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import type { Request, Response } from "express";
import { errorHandler } from "@/middleware/error-handler";
import getLogger from "@/lib/logger";

jest.mock("@/lib/logger", () => {
  const logger = { error: jest.fn() };
  return { __esModule: true, default: () => logger };
});

it.each([
  [undefined, 500, "Internal Server Error"],
  [503, 503, "Internal Server Error"],
  [400, 400, "Original error detail"],
] as const)("handles an error with status %s", (status, expected, message) => {
  const error = Object.assign(
    new Error("Original error detail"),
    status === undefined ? {} : { status },
  );
  const res = { status: jest.fn().mockReturnThis(), send: jest.fn() };
  errorHandler(error, {} as Request, res as unknown as Response, jest.fn());
  expect(res.status).toHaveBeenCalledWith(expected);
  expect(res.send).toHaveBeenCalledWith({
    success: false,
    error: { status: expected, message },
  });
  expect(getLogger("server").error).toHaveBeenCalledWith(error);
});
