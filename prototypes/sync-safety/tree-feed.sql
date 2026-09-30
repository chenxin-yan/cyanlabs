-- THROWAWAY: multi-entry rows on notes-feed.sql's generations/serving/publish; run after notes-feed.sql.
-- Touches only the notes schema. Sync history arrives as adapter-built rows and digest-bound bytes.
CREATE TABLE notes.entries (
  generation text NOT NULL REFERENCES notes.generations, id text NOT NULL, path text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('file', 'dir')), content integer NOT NULL, place integer NOT NULL, hash text, body text,
  PRIMARY KEY (generation, id),
  UNIQUE (generation, path) DEFERRABLE INITIALLY DEFERRED,
  CHECK ((kind = 'dir') = (hash IS NULL) AND (hash IS NULL) = (body IS NULL)));

-- Snapshot rows and their cursor become visible together or not at all.
CREATE FUNCTION notes.install_tree(g text, snapshot_position integer, snapshot_rows jsonb,
  fail_before_checkpoint boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO notes.generations VALUES (g, NULL);
  INSERT INTO notes.entries (generation, id, path, kind, content, place, hash, body)
    SELECT g, r.id, r.path, r.kind, r.content, r.place, r.hash, r.body FROM jsonb_to_recordset(snapshot_rows)
    AS r(id text, path text, kind text, content integer, place integer, hash text, body text);
  IF fail_before_checkpoint THEN RAISE EXCEPTION 'injected projection failure'; END IF;
  UPDATE notes.generations SET position = snapshot_position WHERE name = g;
END;
$$;

-- Every row effect of one whole accepted commit, then its checkpoint, in one transaction.
CREATE FUNCTION notes.apply_tree(g text, event jsonb, fail_before_checkpoint boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE current_position integer;
BEGIN
  PERFORM FROM notes.serving WHERE singleton FOR UPDATE;
  SELECT position INTO STRICT current_position FROM notes.generations WHERE name = g FOR UPDATE;
  IF current_position IS NULL THEN RAISE EXCEPTION 'incomplete generation'; END IF;
  IF (event->>'to')::integer <= current_position THEN RETURN; END IF;
  IF (event->>'from')::integer <> current_position THEN RAISE EXCEPTION 'feed gap'; END IF;
  DELETE FROM notes.entries WHERE generation = g AND (id IN (SELECT jsonb_array_elements_text(event->'removed'))
    OR id IN (SELECT u.id FROM jsonb_to_recordset(event->'upserted') AS u(id text)));
  INSERT INTO notes.entries (generation, id, path, kind, content, place, hash, body)
    SELECT g, r.id, r.path, r.kind, r.content, r.place, r.hash, r.body FROM jsonb_to_recordset(event->'upserted')
    AS r(id text, path text, kind text, content integer, place integer, hash text, body text);
  IF fail_before_checkpoint THEN RAISE EXCEPTION 'injected projection failure'; END IF;
  UPDATE notes.generations SET position = (event->>'to')::integer WHERE name = g;
END;
$$;
