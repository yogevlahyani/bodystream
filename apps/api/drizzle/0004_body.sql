CREATE TABLE "body" (
	"user_id" text PRIMARY KEY NOT NULL,
	"gender" text NOT NULL,
	"height" real NOT NULL,
	"weight" real NOT NULL,
	"body_fat" real,
	"age" integer NOT NULL,
	"wrist" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "body" ADD CONSTRAINT "body_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;