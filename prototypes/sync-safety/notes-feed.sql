-- THROWAWAY: one-file projection, separate from Sync's tables and commit transaction.
CREATE SCHEMA notes;
-- ponytail: retain test generations; production cleanup needs reader/rebuild lifetime coordination.
CREATE TABLE notes.generations (name text PRIMARY KEY, position integer);
CREATE TABLE notes.rows (generation text PRIMARY KEY REFERENCES notes.generations, revision integer NOT NULL, body text NOT NULL);
CREATE TABLE notes.serving (singleton boolean PRIMARY KEY CHECK (singleton), generation text REFERENCES notes.generations);
INSERT INTO notes.serving VALUES (true, NULL);

CREATE FUNCTION notes.apply(g text, event jsonb, fail_before_checkpoint boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE current_position integer;
BEGIN
  PERFORM FROM notes.serving WHERE singleton FOR UPDATE;
  SELECT position INTO STRICT current_position FROM notes.generations WHERE name = g FOR UPDATE;
  IF current_position IS NULL THEN RAISE EXCEPTION 'incomplete generation'; END IF;
  IF (event->>'to')::integer <= current_position THEN RETURN; END IF;
  IF (event->>'from')::integer <> current_position THEN RAISE EXCEPTION 'feed gap'; END IF;
  DELETE FROM notes.rows WHERE generation = g;
  IF event->>'body' IS NOT NULL THEN
    INSERT INTO notes.rows VALUES (g, (event->>'revision')::integer, event->>'body');
  END IF;
  IF fail_before_checkpoint THEN RAISE EXCEPTION 'injected projection failure'; END IF;
  UPDATE notes.generations SET position = (event->>'to')::integer WHERE name = g;
END;
$$;

CREATE FUNCTION notes.publish(g text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE old_position integer; new_position integer;
BEGIN
  PERFORM FROM notes.serving WHERE singleton FOR UPDATE;
  SELECT position INTO old_position FROM notes.generations
    WHERE name = (SELECT generation FROM notes.serving WHERE singleton);
  SELECT position INTO STRICT new_position FROM notes.generations WHERE name = g FOR UPDATE;
  IF new_position IS NULL THEN RAISE EXCEPTION 'incomplete generation'; END IF;
  IF new_position < old_position THEN RAISE EXCEPTION 'rebuild would regress checkpoint'; END IF;
  UPDATE notes.serving SET generation = g WHERE singleton;
END;
$$;
