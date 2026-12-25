CREATE TABLE "label" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"deleted" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "device" ADD COLUMN "live" jsonb;--> statement-breakpoint
ALTER TABLE "device" ADD COLUMN "live_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "device" ADD COLUMN "watched_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "label" ADD CONSTRAINT "label_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "label_user_id_starts_at_index" ON "label" USING btree ("user_id","starts_at");