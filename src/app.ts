// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { isLocalRetrieval } from "@/lib/retrievalEnvironment";
import { createServer as createHttpServer, type Server } from "node:http";
import { createServer } from "node:https";

import express, {
  type Request,
  type Response,
  type NextFunction,
  type ErrorRequestHandler,
} from "express";
import cors from "cors";
import parseCookie from "cookie-parser";
import helmet from "helmet";

import getLogger from "@/lib/logger";
import { errorHandler } from "@/middleware/error-handler";
import { jsonBodyParser } from "@/middleware/json-body";
import retrieval, { isRetrievalEnabled } from "@/routes/retrieval";
import routes from "@/routes/index";

const logger = getLogger("server");
const loggingMiddleware = (
  req: Request,
  _res: Response,
  next: NextFunction,
): void => {
  logger.info(`${req.method} - ${req.url}`);
  next();
};

export const app = express();
app.use(helmet());
app.use(cors());

app.use(jsonBodyParser);

app.use(parseCookie());
app.use(loggingMiddleware);

app.use("/api", routes);

app.use(errorHandler);

export function createRetrievalServer(): Server | undefined {
  if (!isRetrievalEnabled()) return undefined;

  const {
    RETRIEVAL_TLS_CERT: cert,
    RETRIEVAL_TLS_KEY: key,
    RETRIEVAL_EXPORT_TOKEN: token,
  } = process.env;
  const local = isLocalRetrieval();
  if (!token?.trim()) throw new Error("Missing RETRIEVAL_EXPORT_TOKEN");
  if (!local && (!cert?.trim() || !key?.trim())) {
    throw new Error(
      "Dev retrieval requires RETRIEVAL_TLS_CERT, RETRIEVAL_TLS_KEY and RETRIEVAL_EXPORT_TOKEN",
    );
  }

  const workerApp = express();
  workerApp.disable("x-powered-by");
  workerApp.use("/internal/v1/retrieval", retrieval);
  const exportError: ErrorRequestHandler = (_error, _req, res, next) => {
    if (res.headersSent) return next(_error);
    logger.error("Retrieval export failed");
    res.sendStatus(500);
  };
  workerApp.use(exportError);
  if (local) return createHttpServer(workerApp);
  return createServer({ cert, key, minVersion: "TLSv1.2" }, workerApp);
}
