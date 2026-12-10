// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { dbClient } from "@/prisma/client";
import { buildIssueCategorySummary } from "@/lib/resultCategory";
import type {
  ResultCategory,
  ResultWithRelations,
  ResultsStats,
} from "@/types";
import type { TestResultAnalysis } from "@/schemas/testAnalysisSchemas";
import {
  analysisLastErrorSchema,
  analysisMetadataSchema,
  type AnalysisLastError,
  type AnalysisMetadata,
} from "@/schemas/analysisMetadataSchemas";
import { Prisma } from "@prisma/client";

export interface ResultFilters {
  projectId: string;
  tag?: string;
  specId?: string;
  specRecordIds?: string[];
  specFile?: string;
  specName?: string;
  environment?: string;
  type?: string;
  status?: string;
  reviewStatus?: string;
  errorMessage?: string;
  issueName?: string;
  assumption?: "all" | "confirmed" | "not-confirmed";
  from?: string;
  to?: string;
  dates?: string[];
}

export interface AnalysisExportFilters {
  projectId: string;
  dateFrom: Date;
  dateTo: Date;
}

export interface AnalysisExportRow {
  id: string;
  status: string;
  duration: number;
  retry: number;
  reportPortalLink: string | null;
  startTime: Date;
  analysisStatus: string | null;
  analysisCategory: string | null;
  analysisConfidence: number | null;
  analysisConclusion: string | null;
  analysisErrorQuality: number | null;
  analysisErrorQualityConclusion: string | null;
  analysisReviewedAt: Date | null;
  analysisReviewedById: string | null;
  analysisFeedbackCategory: string | null;
  analysisFeedbackConfidence: number | null;
  analysisFeedbackConclusion: string | null;
  spec: {
    id: string;
    key: string;
    file: string;
    title: string;
    tags: Prisma.JsonValue;
  };
  execution: {
    id: string;
    environment: string;
    type: string;
    name: string;
    version: string;
    startedAt: Date;
    createdAt: Date;
  };
}

export interface PersistAnalysisBatchInput {
  projectId: string;
  analyses: TestResultAnalysis[];
  metadata: Map<string, AnalysisMetadata>;
}

export interface PersistAnalysisFailureInput {
  projectId: string;
  failures: Map<
    string,
    {
      status: "failed" | "flaky";
      failure: AnalysisLastError;
    }
  >;
}

const resultStatsSelect = Prisma.validator<Prisma.ResultSelect>()({
  id: true,
  status: true,
  analysisCategory: true,
  analysisFeedbackCategory: true,
  spec: { select: { id: true } },
  execution: { select: { id: true } },
  errors: {
    select: {
      id: true,
      message: true,
      assumptions: {
        select: {
          id: true,
          issue: { select: { id: true, name: true, category: true } },
        },
      },
    },
  },
});

type ResultStatsRow = Prisma.ResultGetPayload<{
  select: typeof resultStatsSelect;
}>;

function applyTagFilter(specFilter: Prisma.SpecWhereInput, tag?: string) {
  if (!tag) return;

  const selectedTags = [
    ...new Set(
      tag
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ];

  if (selectedTags.length === 1) {
    const selectedTag = selectedTags[0];
    if (selectedTag) {
      specFilter.tags = { array_contains: [selectedTag] };
    }
  } else if (selectedTags.length > 1) {
    specFilter.OR = selectedTags.map((selectedTag) => ({
      tags: { array_contains: [selectedTag] },
    }));
  }
}

function appendResultCondition(
  whereClause: Prisma.ResultWhereInput,
  condition: Prisma.ResultWhereInput,
) {
  const existingAnd = whereClause.AND;
  whereClause.AND = [
    ...(Array.isArray(existingAnd)
      ? existingAnd
      : existingAnd
        ? [existingAnd]
        : []),
    condition,
  ];
}

function buildAssumptionCondition(
  assumption: NonNullable<ResultFilters["assumption"]>,
): Prisma.ResultWhereInput {
  return {
    errors: {
      some: {
        assumptions: {
          some:
            assumption === "all"
              ? {}
              : { isConfirmed: assumption === "confirmed" },
        },
      },
    },
  };
}

export const resultModel = {
  findById: async (
    id: number | string,
    projectId: string,
    client: Pick<typeof dbClient, "result">,
  ): Promise<ResultWithRelations | null> => {
    return (await client.result.findFirst({
      where: {
        id: String(id),
        spec: {
          projectId,
        },
        execution: {
          projectId,
        },
      },
      include: {
        spec: true,
        execution: true,
        errors: {
          include: {
            assumptions: {
              include: {
                issue: true,
              },
            },
          },
        },
      },
    })) as ResultWithRelations | null;
  },

  findMany: async (
    filters: ResultFilters,
    page = 1,
    limit?: number,
  ): Promise<ResultWithRelations[]> => {
    const {
      projectId,
      tag,
      specId,
      specRecordIds,
      specFile,
      specName,
      environment,
      type,
      status,
      reviewStatus,
      errorMessage,
      issueName,
      assumption,
      from,
      to,
      dates,
    } = filters;

    let toDate: Date | undefined;
    if (to) {
      toDate = new Date(to);
      toDate.setDate(toDate.getDate() + 1); // +1 day to include results of the whole day
    }

    const whereClause: Prisma.ResultWhereInput = {};

    // Build spec filter (always include projectId)
    whereClause.spec = {};
    whereClause.spec.projectId = projectId;
    if (specId) whereClause.spec.key = specId;
    if (specRecordIds) whereClause.spec.id = { in: specRecordIds };
    if (specFile) whereClause.spec.file = { contains: specFile };
    if (specName) whereClause.spec.title = { contains: specName };
    applyTagFilter(whereClause.spec, tag);

    // Build execution filter (always include projectId)
    whereClause.execution = {};
    whereClause.execution.projectId = projectId;
    if (environment) whereClause.execution.environment = environment;
    if (type) whereClause.execution.type = type;

    // Add other filters
    if (status) whereClause.status = status;

    // Review status filter
    if (reviewStatus) {
      if (reviewStatus.toLowerCase() === "completed") {
        // For 'completed': status is 'passed' OR all assumptions are confirmed
        whereClause.OR = [
          { status: "passed" },
          {
            AND: [
              { status: { not: "passed" } },
              {
                errors: {
                  every: {
                    assumptions: {
                      every: {
                        isConfirmed: true,
                      },
                    },
                  },
                },
              },
              {
                errors: {
                  some: {
                    assumptions: {
                      some: {},
                    },
                  },
                },
              },
            ],
          },
        ];
      } else if (reviewStatus.toLowerCase() === "incompleted") {
        // For 'inCompleted': status is not 'passed' AND (no assumptions OR not all assumptions confirmed)
        whereClause.AND = [
          { status: { not: "passed" } },
          {
            OR: [
              // No assumptions at all
              {
                errors: {
                  every: {
                    assumptions: {
                      none: {},
                    },
                  },
                },
              },
              // Has assumptions but not all are confirmed
              {
                errors: {
                  some: {
                    assumptions: {
                      some: {
                        isConfirmed: false,
                      },
                    },
                  },
                },
              },
            ],
          },
        ];
      }
    }

    if (issueName) {
      appendResultCondition(whereClause, {
        errors: {
          some: {
            assumptions: {
              some: {
                issue: {
                  name: { contains: issueName, mode: "insensitive" },
                },
              },
            },
          },
        },
      });
    }

    if (assumption) {
      appendResultCondition(whereClause, buildAssumptionCondition(assumption));
    }

    if (errorMessage) {
      appendResultCondition(whereClause, {
        errors: {
          some: {
            message: { contains: errorMessage, mode: "insensitive" },
          },
        },
      });
    }

    if (from || to) {
      whereClause.startTime = {};
      if (from) whereClause.startTime.gte = new Date(from);
      if (toDate) whereClause.startTime.lte = toDate;
    }

    if (dates?.length) {
      const selectedDatesCondition: Prisma.ResultWhereInput = {
        OR: dates.map((date) => {
          const start = new Date(date);
          const end = new Date(date);
          end.setUTCDate(end.getUTCDate() + 1);

          return { startTime: { gte: start, lt: end } };
        }),
      };
      const existingAnd = whereClause.AND;
      whereClause.AND = [
        ...(Array.isArray(existingAnd)
          ? existingAnd
          : existingAnd
            ? [existingAnd]
            : []),
        selectedDatesCondition,
      ];
    }

    return (await dbClient.result.findMany({
      where: whereClause,
      ...(limit === undefined
        ? {}
        : {
            skip: (page - 1) * limit,
            take: Number(limit),
          }),
      orderBy: {
        startTime: "desc", // Most recent results first
      },
      include: {
        spec: true,
        execution: true,
        errors: {
          include: {
            assumptions: {
              include: {
                issue: true,
              },
            },
          },
        },
      },
    })) as unknown as ResultWithRelations[];
  },

  count: async (filters: ResultFilters): Promise<number> => {
    const {
      projectId,
      tag,
      specId,
      specRecordIds,
      specFile,
      specName,
      environment,
      type,
      status,
      reviewStatus,
      errorMessage,
      issueName,
      assumption,
      from,
      to,
      dates,
    } = filters;

    let toDate: Date | undefined;
    if (to) {
      toDate = new Date(to);
      toDate.setDate(toDate.getDate() + 1);
    }

    const whereClause: Prisma.ResultWhereInput = {};

    // Build spec filter (always include projectId)
    whereClause.spec = {};
    whereClause.spec.projectId = projectId;
    if (specId) whereClause.spec.key = specId;
    if (specRecordIds) whereClause.spec.id = { in: specRecordIds };
    if (specFile) whereClause.spec.file = { contains: specFile };
    if (specName) whereClause.spec.title = { contains: specName };
    applyTagFilter(whereClause.spec, tag);

    // Build execution filter (always include projectId)
    whereClause.execution = {};
    whereClause.execution.projectId = projectId;
    if (environment) whereClause.execution.environment = environment;
    if (type) whereClause.execution.type = type;

    // Add other filters
    if (status) whereClause.status = status;

    // Review status filter
    if (reviewStatus) {
      if (reviewStatus.toLowerCase() === "completed") {
        // For 'completed': status is 'passed' OR all assumptions are confirmed
        whereClause.OR = [
          { status: "passed" },
          {
            AND: [
              { status: { not: "passed" } },
              {
                errors: {
                  every: {
                    assumptions: {
                      every: {
                        isConfirmed: true,
                      },
                    },
                  },
                },
              },
              {
                errors: {
                  some: {
                    assumptions: {
                      some: {},
                    },
                  },
                },
              },
            ],
          },
        ];
      } else if (reviewStatus.toLowerCase() === "incompleted") {
        // For 'inCompleted': status is not 'passed' AND (no assumptions OR not all assumptions confirmed)
        whereClause.AND = [
          { status: { not: "passed" } },
          {
            OR: [
              // No assumptions at all
              {
                errors: {
                  every: {
                    assumptions: {
                      none: {},
                    },
                  },
                },
              },
              // Has assumptions but not all are confirmed
              {
                errors: {
                  some: {
                    assumptions: {
                      some: {
                        isConfirmed: false,
                      },
                    },
                  },
                },
              },
            ],
          },
        ];
      }
    }

    // Issue name filter
    if (issueName) {
      appendResultCondition(whereClause, {
        errors: {
          some: {
            assumptions: {
              some: {
                issue: {
                  name: { contains: issueName, mode: "insensitive" },
                },
              },
            },
          },
        },
      });
    }

    if (assumption) {
      appendResultCondition(whereClause, buildAssumptionCondition(assumption));
    }

    if (errorMessage) {
      appendResultCondition(whereClause, {
        errors: {
          some: {
            message: { contains: errorMessage, mode: "insensitive" },
          },
        },
      });
    }

    if (from || to) {
      whereClause.startTime = {};
      if (from) whereClause.startTime.gte = new Date(from);
      if (toDate) whereClause.startTime.lte = toDate;
    }

    if (dates?.length) {
      const selectedDatesCondition: Prisma.ResultWhereInput = {
        OR: dates.map((date) => {
          const start = new Date(date);
          const end = new Date(date);
          end.setUTCDate(end.getUTCDate() + 1);

          return { startTime: { gte: start, lt: end } };
        }),
      };
      const existingAnd = whereClause.AND;
      whereClause.AND = [
        ...(Array.isArray(existingAnd)
          ? existingAnd
          : existingAnd
            ? [existingAnd]
            : []),
        selectedDatesCondition,
      ];
    }

    return await dbClient.result.count({
      where: whereClause,
    });
  },

  findManyBySpecRecordIds: async (
    specRecordIds: string[],
    projectId: string,
    page = 1,
    limit = 30,
  ): Promise<ResultWithRelations[]> => {
    if (specRecordIds.length === 0) {
      return [];
    }

    return (await dbClient.result.findMany({
      where: {
        spec: {
          id: { in: specRecordIds },
          projectId,
        },
        execution: { projectId },
      },
      skip: (page - 1) * limit,
      take: limit,
      orderBy: [{ startTime: "desc" }, { id: "desc" }],
      include: {
        spec: true,
        execution: true,
        errors: {
          include: {
            assumptions: {
              include: {
                issue: true,
              },
            },
          },
        },
      },
    })) as unknown as ResultWithRelations[];
  },

  countBySpecRecordIds: async (
    specRecordIds: string[],
    projectId: string,
  ): Promise<number> => {
    if (specRecordIds.length === 0) {
      return 0;
    }

    return await dbClient.result.count({
      where: {
        spec: {
          id: { in: specRecordIds },
          projectId,
        },
        execution: { projectId },
      },
    });
  },

  findSpecTags: async (filters: ResultFilters): Promise<Prisma.JsonValue[]> => {
    const {
      projectId,
      tag,
      specId,
      specRecordIds,
      specFile,
      specName,
      environment,
      type,
      status,
      assumption,
      from,
      to,
      dates,
    } = filters;
    const specWhere: Prisma.SpecWhereInput = { projectId };
    if (specId) specWhere.key = specId;
    if (specRecordIds) specWhere.id = { in: specRecordIds };
    if (specFile) specWhere.file = { contains: specFile };
    if (specName) specWhere.title = { contains: specName };
    applyTagFilter(specWhere, tag);

    const resultWhere: Prisma.ResultWhereInput = {
      execution: {
        projectId,
        ...(environment && { environment }),
        ...(type && { type }),
      },
      ...(status && { status }),
    };
    if (from || to) {
      const toDate = to ? new Date(to) : undefined;
      toDate?.setDate(toDate.getDate() + 1);
      resultWhere.startTime = {
        ...(from && { gte: new Date(from) }),
        ...(toDate && { lte: toDate }),
      };
    }
    if (dates?.length) {
      resultWhere.AND = [
        {
          OR: dates.map((date) => {
            const start = new Date(date);
            const end = new Date(date);
            end.setUTCDate(end.getUTCDate() + 1);
            return { startTime: { gte: start, lt: end } };
          }),
        },
      ];
    }
    if (assumption) {
      appendResultCondition(resultWhere, buildAssumptionCondition(assumption));
    }

    const rows = await dbClient.spec.findMany({
      where: {
        ...specWhere,
        results: { some: resultWhere },
      },
      select: { tags: true },
    });
    return rows.map((row) => row.tags);
  },

  findForAnalysisExport: async (
    filters: AnalysisExportFilters,
  ): Promise<AnalysisExportRow[]> => {
    const { projectId, dateFrom, dateTo } = filters;

    const whereClause: Prisma.ResultWhereInput = {
      spec: { projectId },
      execution: { projectId },
    } as Prisma.ResultWhereInput;

    (whereClause as Record<string, unknown>).analysisReviewedById = {
      not: null,
    };

    whereClause.startTime = {
      gte: dateFrom,
      lte: dateTo,
    };

    const selectFields = {
      id: true,
      status: true,
      duration: true,
      retry: true,
      reportPortalLink: true,
      startTime: true,
      analysisStatus: true,
      analysisCategory: true,
      analysisConfidence: true,
      analysisConclusion: true,
      analysisErrorQuality: true,
      analysisErrorQualityConclusion: true,
      analysisReviewedAt: true,
      analysisReviewedById: true,
      analysisFeedbackCategory: true,
      analysisFeedbackConfidence: true,
      analysisFeedbackConclusion: true,
      spec: {
        select: {
          id: true,
          key: true,
          file: true,
          title: true,
          tags: true,
        },
      },
      execution: {
        select: {
          id: true,
          environment: true,
          type: true,
          name: true,
          version: true,
          startedAt: true,
          createdAt: true,
        },
      },
    } as unknown as Prisma.ResultSelect;

    return (await dbClient.result.findMany({
      where: whereClause,
      orderBy: {
        startTime: "asc",
      },
      select: selectFields,
    })) as unknown as AnalysisExportRow[];
  },

  getStats: async (filters: {
    projectId: string;
    dates?: string[] | undefined;
  }): Promise<ResultsStats> => {
    const { projectId, dates } = filters;

    const whereClause: Prisma.ResultWhereInput = {};

    // Always filter by projectId through spec and execution relations
    whereClause.spec = { projectId };
    whereClause.execution = { projectId };

    if (dates && dates.length > 0) {
      // For each date, create a range from start of day to end of day
      const dateRanges = dates.map((dateStr) => {
        const startOfDay = new Date(dateStr);
        startOfDay.setHours(0, 0, 0, 0);

        const endOfDay = new Date(dateStr);
        endOfDay.setHours(23, 59, 59, 999);

        return {
          AND: [
            { spec: { projectId } },
            { execution: { projectId } },
            {
              startTime: {
                gte: startOfDay,
                lte: endOfDay,
              },
            },
          ],
        };
      });

      // Use OR to match any of the specified dates, but always require projectId
      whereClause.OR = dateRanges;
    }

    // Single database query to get all results with only the statistics fields.
    const results: ResultStatsRow[] = await dbClient.result.findMany({
      where: whereClause,
      select: resultStatsSelect,
    });

    // Track unique entity IDs and issue names for final counts.
    const specIds = new Set<string>();
    const executionIds = new Set<string>();
    const errorIds = new Set<string>();
    const assumptionIds = new Set<string>();
    const resultIds = new Set<string>();
    const issueMap = new Map<
      string,
      { name: string; category: ResultCategory }
    >();

    // Local tracking for errors and distinct results linked to each issue.
    const errorCounts = new Map<string, number>();
    const issueResults = new Map<
      string,
      Map<
        string,
        {
          id: string;
          analysisCategory: string | null;
          analysisFeedbackCategory: string | null;
        }
      >
    >();

    // Initialize stats object
    const stats: ResultsStats = {
      byStatus: { passed: 0, failed: 0, skipped: 0, timedOut: 0 },
      byStatusTotal: 0,
      entityCounts: {
        specs: 0,
        results: 0,
        executions: 0,
        issues: 0,
        errors: 0,
        assumptions: 0,
      },
      topErrors: [],
      topIssues: [],
    };

    // Single pass through all results to calculate everything
    for (const result of results) {
      // Count by status
      if (result.status && result.status in stats.byStatus) {
        stats.byStatus[result.status as keyof typeof stats.byStatus]++;
      }

      // Track unique entities
      specIds.add(result.spec.id);
      executionIds.add(result.execution.id);
      resultIds.add(result.id);

      // Process errors and assumptions
      result.errors?.forEach((error) => {
        errorIds.add(error.id);

        // Count error messages
        const errorMessage = error.message ?? "Unknown Error";
        errorCounts.set(errorMessage, (errorCounts.get(errorMessage) ?? 0) + 1);

        // Process assumptions
        error.assumptions?.forEach((assumption) => {
          assumptionIds.add(assumption.id);
          // Process issues
          if (assumption.issue) {
            const issue = assumption.issue;
            if (!issueMap.has(issue.id)) {
              issueMap.set(issue.id, {
                name: issue.name,
                category: issue.category as ResultCategory,
              });
            }

            const hasConfirmedFeedback =
              result.analysisFeedbackCategory !== null &&
              result.analysisFeedbackCategory !== undefined;

            if (hasConfirmedFeedback) {
              const linkedResults =
                issueResults.get(issue.id) ??
                new Map<
                  string,
                  {
                    id: string;
                    analysisCategory: string | null;
                    analysisFeedbackCategory: string | null;
                  }
                >();
              linkedResults.set(result.id, {
                id: result.id,
                analysisCategory: result.analysisCategory,
                analysisFeedbackCategory: result.analysisFeedbackCategory,
              });
              issueResults.set(issue.id, linkedResults);
            }
          }
        });
      });
    }

    // Set final counts
    stats.entityCounts.specs = specIds.size;
    stats.entityCounts.results = resultIds.size;
    stats.entityCounts.executions = executionIds.size;
    stats.entityCounts.issues = issueMap.size;
    stats.entityCounts.errors = errorIds.size;
    stats.entityCounts.assumptions = assumptionIds.size;

    // Calculate total status count
    stats.byStatusTotal = Object.values(stats.byStatus).reduce(
      (acc, count) => acc + count,
      0,
    );

    // Calculate top 10 errors and issues
    stats.topErrors = Array.from(errorCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([title, count]) => ({ title, count }));

    stats.topIssues = Array.from(issueResults.entries())
      .sort((a, b) => b[1].size - a[1].size)
      .slice(0, 10)
      .map(([issueId, linkedResults]) => {
        const issue = issueMap.get(issueId);
        const category = issue?.category ?? "other";

        return {
          id: issueId,
          title: issue?.name ?? "Unknown Issue Name",
          count: linkedResults.size,
          category,
          categorySummary: buildIssueCategorySummary(
            Array.from(linkedResults.values()),
            category,
          ),
        };
      });

    return stats;
  },

  updateAnalysis: async (
    resultId: number | string,
    analysisData: {
      analysisStatus?: string;
      analysisCategory?: string;
      analysisConfidence?: number;
      analysisConclusion?: string;
    },
    client: Prisma.TransactionClient,
  ): Promise<ResultWithRelations> => {
    const updatedResult = await client.result.update({
      where: {
        id: String(resultId),
      },
      data: analysisData,
      include: {
        spec: true,
        execution: true,
        errors: {
          include: {
            result: true,
            assumptions: {
              include: {
                issue: true,
              },
            },
          },
        },
      },
    });

    return updatedResult;
  },

  persistAnalysisBatch: async (
    input: PersistAnalysisBatchInput,
  ): Promise<void> => {
    if (input.analyses.length === 0) return;

    try {
      await dbClient.$transaction(async (tx) => {
        for (const analysis of input.analyses) {
          const metadata = analysisMetadataSchema.parse(
            input.metadata.get(analysis.id),
          );
          const updated = await tx.result.updateMany({
            where: {
              id: analysis.id,
              status: analysis.status,
              spec: { projectId: input.projectId },
              execution: { projectId: input.projectId },
            },
            data: {
              analysisStatus: analysis.status,
              analysisCategory: analysis.category,
              analysisConfidence: analysis.confidence,
              analysisConclusion: analysis.conclusion,
              analysisErrorQuality: analysis.errorQuality,
              analysisErrorQualityConclusion: analysis.errorQualityConclusion,
              analysisMetadata: metadata as Prisma.InputJsonValue,
              analysisLastError: Prisma.DbNull,
            },
          });
          if (updated.count !== 1) {
            throw new Error("Analysis batch scope mismatch");
          }
        }
      });
    } catch {
      throw new Error("Could not persist the complete analysis batch");
    }
  },

  recordAnalysisFailures: async (
    input: PersistAnalysisFailureInput,
  ): Promise<void> => {
    if (input.failures.size === 0) return;

    try {
      await dbClient.$transaction(async (tx) => {
        for (const [id, { status, failure }] of input.failures) {
          const validatedFailure = analysisLastErrorSchema.parse(failure);
          const updated = await tx.result.updateMany({
            where: {
              id,
              status,
              spec: { projectId: input.projectId },
              execution: { projectId: input.projectId },
            },
            data: {
              analysisLastError: validatedFailure as Prisma.InputJsonValue,
            },
          });
          if (updated.count !== 1) {
            throw new Error("Analysis failure scope mismatch");
          }
        }
      });
    } catch {
      throw new Error("Could not persist sanitized analysis failure metadata");
    }
  },

  updateAnalysisFeedback: async (
    resultId: number | string,
    feedbackData: {
      analysisReviewedAt?: Date;
      analysisReviewedById?: string;
      analysisFeedbackCategory?: string;
      analysisFeedbackConfidence?: number;
      analysisFeedbackConclusion?: string;
    },
    client: Prisma.TransactionClient,
  ): Promise<ResultWithRelations> => {
    const updatedResult = await client.result.update({
      where: {
        id: String(resultId),
      },
      data: feedbackData as Prisma.ResultUpdateInput,
      include: {
        spec: true,
        execution: true,
        errors: {
          include: {
            result: true,
            assumptions: {
              include: {
                issue: true,
              },
            },
          },
        },
      },
    });

    return updatedResult as ResultWithRelations;
  },

  delete: async (
    id: string,
    projectId: string,
    client: Prisma.TransactionClient,
  ): Promise<void> => {
    const existingResult = await client.result.findFirst({
      where: {
        id,
        spec: {
          projectId,
        },
        execution: {
          projectId,
        },
      },
      include: {
        errors: {
          include: {
            assumptions: true,
          },
        },
      },
    });

    if (!existingResult) {
      throw new Error(`Result with ID ${id} not found`);
    }

    for (const error of existingResult.errors) {
      if (error.assumptions.length > 0) {
        await client.assumption.deleteMany({
          where: {
            resultErrorId: error.id,
          },
        });
      }
    }

    await client.resultError.deleteMany({
      where: {
        resultId: id,
      },
    });

    await client.result.delete({
      where: { id },
    });
  },
};
