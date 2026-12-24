CREATE TABLE "backup_runs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "backup_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"kind" text NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"succeeded" boolean NOT NULL,
	"release" text NOT NULL,
	"schema_version" text NOT NULL,
	CONSTRAINT "backup_runs_kind_check" CHECK ("kind" in ('backup', 'weekly', 'monthly'))
);
