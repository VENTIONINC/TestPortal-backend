import { PrismaClient } from "@prisma/client";

export const dbClient = new PrismaClient({
  omit: {
    result: {
      analysisMetadata: true,
      analysisLastError: true,
    },
  },
});
