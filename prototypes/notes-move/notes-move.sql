-- THROWAWAY Notes-side additions, run after sync-safety/notes-feed.sql and tree-feed.sql. Touches only `notes`.
-- Index worker control (fault injection) and its last error, separate from the coherent generations.
CREATE TABLE notes.worker (singleton boolean PRIMARY KEY CHECK (singleton),
  state text NOT NULL CHECK (state IN ('running', 'stopped', 'failing', 'rebuilding')), error text);
INSERT INTO notes.worker VALUES (true, 'running', NULL);
-- Outside-move suggestions (Q65) are derived rows of ONE generation, written in the same transaction as the commit in
-- which one non-empty file disappeared and one byte-identical file appeared (unique both ways). `links` is the record:
-- every link that named the removed file just before (inbound) and every link inside it (own), each with its note id,
-- content revision, span, authored spelling, the file it named and whether it was a correct file-relative path.
-- Every such pair gets a row, even with nothing recorded, so later suggestions can follow the pairing.
-- state: NULL pending | 'resolved' (nothing left to repair, set by the index) | 'dismissed' (by the owner).
-- A rebuilt generation does not have them (Q66).
CREATE TABLE notes.suggestions (generation text NOT NULL REFERENCES notes.generations, position integer NOT NULL,
  removed text NOT NULL, removed_path text NOT NULL, removed_revision integer NOT NULL, created text NOT NULL,
  created_path text NOT NULL, created_revision integer NOT NULL, hash text NOT NULL, links jsonb NOT NULL,
  state text CHECK (state IN ('resolved', 'dismissed')), PRIMARY KEY (generation, created));
