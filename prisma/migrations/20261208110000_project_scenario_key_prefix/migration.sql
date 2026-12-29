ALTER TABLE "Project"
  ADD COLUMN "scenarioKeyPrefix" VARCHAR(3) NOT NULL DEFAULT 'TMS',
  ADD CONSTRAINT "Project_scenarioKeyPrefix_format" CHECK ("scenarioKeyPrefix" COLLATE "C" ~ '^[A-Z]{3}$');
