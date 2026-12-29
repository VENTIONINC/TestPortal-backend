// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

export function isLocalRetrieval(): boolean {
  return (
    process.env.NODE_ENV === "development" &&
    process.env.RETRIEVAL_ENV === "local" &&
    !process.env.AWS_EXECUTION_ENV &&
    !process.env.ECS_CONTAINER_METADATA_URI_V4
  );
}
