CREATE TABLE "probe_records" (
	"id" integer PRIMARY KEY,
	"title" text NOT NULL,
	"optional" text,
	"at" timestamp with time zone NOT NULL,
	"data" jsonb NOT NULL,
	"tags" text[] NOT NULL
);
