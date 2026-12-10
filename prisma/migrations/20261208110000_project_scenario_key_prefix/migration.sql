ALTER TABLE "Project"
  ADD COLUMN "scenarioKeyPrefix" VARCHAR(5) NOT NULL DEFAULT 'TMS',
  ADD CONSTRAINT "Project_scenarioKeyPrefix_format" CHECK ("scenarioKeyPrefix" COLLATE "C" ~ '^[A-Z]{1,5}$');
