-- Keep legacy FinanceTransaction rows unchanged because each row was counted as a real dated expense in its month.
DO $$
DECLARE
  existing_sub_title_keys text[] := ARRAY[]::text[];
  rec record;
  parsed jsonb;
  recurring_norm text;
BEGIN
  FOR rec IN
    SELECT
      lower(btrim(i."title", E' \t\n\r')) AS title_key,
      i."metadata"
    FROM "Item" AS i
    WHERE i."type" = 'finance'
      AND i."status" = 'active'
      AND i."title" IS NOT NULL
      AND i."metadata" IS NOT NULL
      AND btrim(i."metadata", E' \t\n\r') <> ''
  LOOP
    BEGIN
      parsed := rec.metadata::jsonb;
    EXCEPTION WHEN data_exception OR program_limit_exceeded THEN
      CONTINUE;
    END;

    IF parsed IS NULL OR jsonb_typeof(parsed) <> 'object' THEN
      CONTINUE;
    END IF;

    IF jsonb_typeof(parsed -> 'kind') = 'string'
       AND parsed ->> 'kind' = 'subscription' THEN
      existing_sub_title_keys := array_append(existing_sub_title_keys, rec.title_key);
      CONTINUE;
    END IF;

    IF jsonb_typeof(parsed -> 'subscription') = 'boolean'
       AND (parsed -> 'subscription') = 'true'::jsonb
       AND jsonb_typeof(parsed -> 'recurring') = 'string' THEN
      recurring_norm := lower(btrim(parsed ->> 'recurring', E' \t\n\r'));
      IF recurring_norm <> '' AND recurring_norm <> 'one-time' THEN
        existing_sub_title_keys := array_append(existing_sub_title_keys, rec.title_key);
      END IF;
    END IF;
  END LOOP;

  WITH candidates AS (
    SELECT
      tx."id",
      btrim(COALESCE(NULLIF(btrim(tx."note", E' \t\n\r'), ''), tx."category"), E' \t\n\r') AS title,
      tx."amount",
      tx."currency",
      tx."recurringRule",
      tx."category",
      tx."occurredAt"
    FROM "FinanceTransaction" AS tx
    WHERE tx."kind" = 'expense'
      AND tx."recurringRule" IN ('daily', 'weekly', 'monthly', 'yearly')
  ),
  latest_per_title AS (
    SELECT DISTINCT ON (lower(c.title))
      c."id",
      c.title,
      lower(c.title) AS title_key,
      c."amount",
      c."currency",
      c."recurringRule",
      c."category",
      c."occurredAt"
    FROM candidates AS c
    WHERE c.title <> ''
    ORDER BY lower(c.title), c."occurredAt" DESC, c."id" DESC
  )
  INSERT INTO "Item" ("id", "type", "title", "status", "domainId", "dueDate", "metadata", "updatedAt")
  SELECT
    'legacysub_' || l."id",
    'finance',
    l.title,
    'active',
    (SELECT d."id" FROM "Domain" AS d WHERE d."key" = 'finance' LIMIT 1),
    l."occurredAt",
    json_build_object(
      'kind', 'subscription',
      'amount', l."amount",
      'currency', l."currency",
      'recurring', l."recurringRule",
      'category', l."category",
      'legacyTransactionId', l."id"
    )::text,
    NOW()
  FROM latest_per_title AS l
  WHERE NOT COALESCE(l.title_key = ANY(existing_sub_title_keys), false)
  ON CONFLICT ("id") DO NOTHING;
END;
$$;
