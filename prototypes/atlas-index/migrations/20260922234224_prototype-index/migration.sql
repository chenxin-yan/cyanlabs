CREATE SCHEMA "atlas_index_prototype";
--> statement-breakpoint
CREATE TABLE "atlas_index_prototype"."links" (
	"source" text NOT NULL,
	"target" text NOT NULL,
	"resolvedPath" text,
	"resolution" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "atlas_index_prototype"."notes" (
	"path" text PRIMARY KEY,
	"revision" integer NOT NULL,
	"noteId" text,
	"filename" text NOT NULL,
	"role" text,
	"status" text,
	"draft" boolean NOT NULL,
	"malformed" boolean NOT NULL
);
--> statement-breakpoint
CREATE INDEX "links_resolvedPath_index" ON "atlas_index_prototype"."links" ("resolvedPath");--> statement-breakpoint
CREATE INDEX "links_target_index" ON "atlas_index_prototype"."links" ("target");--> statement-breakpoint
CREATE INDEX "notes_role_status_index" ON "atlas_index_prototype"."notes" ("role","status");--> statement-breakpoint
CREATE INDEX "notes_noteId_index" ON "atlas_index_prototype"."notes" ("noteId");--> statement-breakpoint
CREATE INDEX "notes_filename_index" ON "atlas_index_prototype"."notes" ("filename");