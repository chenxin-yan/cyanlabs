CREATE TABLE "collection_probe_counters" (
	"id" integer PRIMARY KEY,
	"value" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "collection_probe_labels" (
	"id" integer PRIMARY KEY,
	"title" text NOT NULL
);
