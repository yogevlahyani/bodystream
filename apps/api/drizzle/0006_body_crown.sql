ALTER TABLE "body" ADD COLUMN "crown" text;--> statement-breakpoint
-- As most watches are worn.
UPDATE "body" SET "crown" = CASE "wrist" WHEN 'left' THEN 'hand' ELSE 'elbow' END;--> statement-breakpoint
ALTER TABLE "body" ALTER COLUMN "crown" SET NOT NULL;
