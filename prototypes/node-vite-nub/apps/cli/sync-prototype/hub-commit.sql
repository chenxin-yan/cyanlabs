-- THROWAWAY: one fixed file, one commit authority; not an OS migration/API.
CREATE SCHEMA probe;
SET search_path = probe;
CREATE TABLE head (singleton boolean PRIMARY KEY CHECK (singleton), revision integer NOT NULL, hash text);
INSERT INTO head VALUES (true, 0, NULL);
CREATE TABLE receipts (id text PRIMARY KEY, request jsonb NOT NULL, outcome jsonb NOT NULL);
CREATE TABLE revisions (revision integer PRIMARY KEY, hash text, operation text NOT NULL UNIQUE);
CREATE TABLE conflicts (id text PRIMARY KEY, request jsonb NOT NULL, resolved_at integer);

CREATE FUNCTION submit(request jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  current head;
  previous receipts;
  result jsonb;
  operation text := request->>'id';
  candidate text := request->>'hash';
  resolution text := request->>'resolve';
BEGIN
  -- This lock orders SQL commits, not filesystem materializers.
  SELECT * INTO STRICT current FROM head WHERE singleton FOR UPDATE;
  SELECT * INTO previous FROM receipts WHERE id = operation;
  IF FOUND THEN
    IF previous.request <> request THEN
      RAISE EXCEPTION 'operation identity reused with different input';
    END IF;
    RETURN previous.outcome;
  END IF;

  IF current.revision <> (request->>'expected')::integer OR
    (resolution IS NOT NULL AND NOT EXISTS (
      SELECT FROM conflicts WHERE id = resolution AND resolved_at IS NULL
    )) THEN
    INSERT INTO conflicts VALUES (operation, request, NULL);
    result := jsonb_build_object('kind', 'conflict', 'id', operation, 'observed', current.revision);
  ELSE
    current.revision := current.revision + 1;
    INSERT INTO revisions VALUES (current.revision, candidate, operation);
    UPDATE head SET revision = current.revision, hash = candidate WHERE singleton;
    IF resolution IS NOT NULL THEN
      UPDATE conflicts SET resolved_at = current.revision WHERE id = resolution;
    END IF;
    result := jsonb_build_object('kind', 'accepted', 'id', operation, 'revision', current.revision);
  END IF;
  INSERT INTO receipts VALUES (operation, request, result);
  RETURN result;
END;
$$;
