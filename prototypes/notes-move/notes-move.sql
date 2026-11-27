-- THROWAWAY Notes-side additions, run after sync-safety/notes-feed.sql and tree-feed.sql. Touches only `notes`.
-- Index worker control (fault injection) and its last error, separate from the coherent generations.
CREATE TABLE notes.worker (singleton boolean PRIMARY KEY CHECK (singleton),
  state text NOT NULL CHECK (state IN ('running', 'stopped', 'failing', 'rebuilding')), error text);
INSERT INTO notes.worker VALUES (true, 'running', NULL);
-- Retarget suggestions are derived rows of ONE generation, written in the same transaction as the commit
-- that removed one file and created one byte-identical file. `links` records which notes pointed at the removed
-- file just before (note id, content revision, each link's span and authored spelling). A rebuilt generation
-- does not have them.
CREATE TABLE notes.suggestions (generation text NOT NULL REFERENCES notes.generations, position integer NOT NULL,
  removed text NOT NULL, removed_path text NOT NULL, created text NOT NULL, hash text NOT NULL, links jsonb NOT NULL,
  PRIMARY KEY (generation, created));
