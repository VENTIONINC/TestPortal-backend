// Copyright 2026 VENSOLUTIONSGROUP LTD
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";

const describePostgres =
  process.env.RUN_POSTGRES_INTEGRATION_TESTS === "1" ? describe : describe.skip;

describePostgres("project scenario prefix migration", () => {
  it("defaults existing and new projects to TMS without changing issued numbers, keys or run snapshots", async () => {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await client.query("BEGIN");
      const schema = `prefix_${randomUUID().replaceAll("-", "")}`;
      await client.query(`CREATE SCHEMA "${schema}"`);
      await client.query(`SET LOCAL search_path TO "${schema}"`);
      await client.query(`
        CREATE TABLE "Project" (id INTEGER PRIMARY KEY, "lastScenarioNumber" INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE "TestScenario" ("projectId" INTEGER, "scenarioNumber" INTEGER, "scenarioKey" TEXT);
        CREATE TABLE "ManualTestRunScenario" (id INTEGER PRIMARY KEY, "sourceScenarioKey" VARCHAR(100) NOT NULL);
        INSERT INTO "Project" VALUES (1, 42);
        INSERT INTO "TestScenario" VALUES (1, 41, 'TMS-41'), (1, 42, 'TMS-42');
        INSERT INTO "ManualTestRunScenario" VALUES (1, 'TMS-42'), (2, 'legacy key');
        DELETE FROM "TestScenario" WHERE "scenarioNumber" = 42;
      `);
      const readHistory = async () => ({
        counters: (
          await client.query(
            'SELECT id, "lastScenarioNumber" FROM "Project" ORDER BY id',
          )
        ).rows,
        scenarios: (
          await client.query(
            'SELECT * FROM "TestScenario" ORDER BY "scenarioNumber"',
          )
        ).rows,
        snapshots: (
          await client.query(
            'SELECT * FROM "ManualTestRunScenario" ORDER BY id',
          )
        ).rows,
      });
      const history = await readHistory();
      await client.query(
        readFileSync(
          "prisma/migrations/20261208110000_project_scenario_key_prefix/migration.sql",
          "utf8",
        ),
      );
      expect(await readHistory()).toEqual(history);
      await client.query('INSERT INTO "Project" (id) VALUES (2)');
      expect(
        (
          await client.query(
            'SELECT "scenarioKeyPrefix" FROM "Project" ORDER BY id',
          )
        ).rows,
      ).toEqual([{ scenarioKeyPrefix: "TMS" }, { scenarioKeyPrefix: "TMS" }]);
      await client.query(
        'UPDATE "Project" SET "scenarioKeyPrefix" = $1 WHERE id = 1',
        ["ABC"],
      );
      for (const [prefix, code] of [
        ["AB", "23514"],
        ["ABCD", "22001"],
        ["AbC", "23514"],
        ["A1C", "23514"],
      ]) {
        await client.query("SAVEPOINT prefix_constraint");
        await expect(
          client.query(
            'UPDATE "Project" SET "scenarioKeyPrefix" = $1 WHERE id = 1',
            [prefix],
          ),
        ).rejects.toMatchObject({ code });
        await client.query("ROLLBACK TO SAVEPOINT prefix_constraint");
      }
      await expect(
        client.query(
          'UPDATE "Project" SET "scenarioKeyPrefix" = NULL WHERE id = 1',
        ),
      ).rejects.toMatchObject({ code: "23502" });
    } finally {
      await client.query("ROLLBACK");
      await client.end();
    }
  });
});
