-- THROWAWAY: metadata admission only, not multi-file durable publication.
CREATE SCHEMA probe;
SET search_path = probe;
CREATE TABLE directory_state (singleton boolean PRIMARY KEY CHECK (singleton), generation integer NOT NULL, tree jsonb NOT NULL);
INSERT INTO directory_state VALUES (true, 0, '{}'::jsonb);
CREATE TABLE receipts (id text PRIMARY KEY, request jsonb NOT NULL, outcome jsonb NOT NULL);
CREATE TABLE directory_revisions (generation integer PRIMARY KEY, tree jsonb NOT NULL);

CREATE FUNCTION publish_directory(proposal jsonb, observed integer, decision jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  current directory_state;
  previous receipts;
  result jsonb;
BEGIN
  SELECT * INTO STRICT current FROM directory_state WHERE singleton FOR UPDATE;
  SELECT * INTO previous FROM receipts WHERE id = proposal->>'id';
  IF FOUND THEN
    IF previous.request <> proposal THEN RAISE EXCEPTION 'operation identity reused'; END IF;
    RETURN previous.outcome;
  END IF;
  IF current.generation <> observed THEN RETURN '{"kind":"retry"}'::jsonb; END IF;
  IF decision ? 'reason' THEN
    result := jsonb_build_object('kind', 'conflict', 'reason', decision->>'reason', 'generation', current.generation);
  ELSE
    current.generation := current.generation + 1;
    UPDATE directory_state SET generation = current.generation, tree = decision->'tree' WHERE singleton;
    INSERT INTO directory_revisions VALUES (current.generation, decision->'tree');
    result := jsonb_build_object('kind', 'accepted', 'generation', current.generation);
  END IF;
  INSERT INTO receipts VALUES (proposal->>'id', proposal, result);
  RETURN result;
END;
$$;
