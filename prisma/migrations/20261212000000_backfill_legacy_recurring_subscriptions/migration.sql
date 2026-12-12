-- Keep legacy FinanceTransaction rows unchanged because each row was counted as a real dated expense in its month.
WITH candidates AS (
  SELECT
    tx."id",
    btrim(COALESCE(NULLIF(btrim(tx."note"), ''), tx."category")) AS title,
    lower(btrim(COALESCE(NULLIF(btrim(tx."note"), ''), tx."category"))) AS title_key,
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
  SELECT DISTINCT ON (c.title_key)
    c."id",
    c.title,
    c.title_key,
    c."amount",
    c."currency",
    c."recurringRule",
    c."category",
    c."occurredAt"
  FROM candidates AS c
  WHERE c.title <> ''
  ORDER BY c.title_key, c."occurredAt" DESC, c."id" DESC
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
WHERE NOT EXISTS (
  SELECT 1
  FROM "Item" AS i
  WHERE i."type" = 'finance'
    AND i."status" = 'active'
    AND lower(btrim(i."title")) = l.title_key
    AND (
      i."metadata" ~ '"kind"[[:space:]]*:[[:space:]]*"subscription"'
      OR (
        i."metadata" ~ '"subscription"[[:space:]]*:[[:space:]]*true([[:space:],}]|$)'
        AND i."metadata" ~ '"recurring"[[:space:]]*:[[:space:]]*"[^"]+"'
        AND i."metadata" !~* '"recurring"[[:space:]]*:[[:space:]]*"[[:space:]]*(one-time)?[[:space:]]*"'
      )
    )
)
ON CONFLICT ("id") DO NOTHING;
