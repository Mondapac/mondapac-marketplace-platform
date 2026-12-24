-- Read-only impact report: how many product texts already use the claim words of a certification
-- type that is about to be seeded active (first use: `organic`, config/certification-seed/AU.json).
-- Once the type is live, such a text cannot be saved again without the word being removed; what is
-- published stays published. Changes nothing.
--
-- Run it BEFORE the release that adds the type, with a read-only role:
--   psql "$READ_ONLY_DATABASE_URL" -v market=AU -v type=organic -v words='organic,certified organic' \
--     -f scripts/db/reports/claim-word-product-texts.sql
-- `market` is one Market id, `type` the seed code, `words` the claim terms, comma separated.
--
-- Two answers:
-- 1. The type row, if the code is already there. No row: the seed job creates it. `active` or
--    `inactive`: the job leaves it as it is. `proposed`, `rejected` or `withdrawn`: the job logs
--    `type.seed-code-not-live` every day and does not create it; what to do is in
--    docs/modules/certification/notes.md, "Organic in the seed".
-- 2. Products and Offers with at least one matching text, per place.
--
-- The comparison is a close copy of the claim-text matcher, not the matcher itself: case, spaces,
-- punctuation and stretched letters are folded, and the word is also found inside a longer one
-- ("inorganic"). Look-alike letters and digits for letters are not folded, so read it as "at
-- least". The exact count for published texts is POST /catalog/admin/claim-terms/impact-count.
-- Not counted: category, attribute, topic, brand, store and blog texts.

\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '120s';
SET LOCAL lock_timeout = '5s';

\echo '== The type today (no row: the seed job will create it) =='
SELECT code, status, version, created_at
FROM certification.certification_types
WHERE market_id = :'market' AND code = :'type';

\echo '== Products and Offers whose text uses a claim word =='
WITH words AS (
  SELECT regexp_replace(regexp_replace(lower(normalize(w, NFKC)), '[^[:alnum:]]', '', 'g'),
                        '(.)\1+', '\1', 'g') AS word
  FROM unnest(string_to_array(:'words', ',')) AS w
), texts AS (
  SELECT 'product, published' AS place, p.id, f.body
  FROM catalog.products p
  JOIN catalog.product_revision_texts t
    ON t.market_id = p.market_id AND t.revision_id = p.published_revision_id
  CROSS JOIN LATERAL (VALUES (t.name), (t.short_description), (t.description)) AS f(body)
  WHERE p.market_id = :'market' AND p.status = 'published'
  UNION ALL
  SELECT 'product, waiting for review', p.id, f.body
  FROM catalog.products p
  JOIN catalog.product_revision_texts t
    ON t.market_id = p.market_id AND t.revision_id = p.pending_revision_id
  CROSS JOIN LATERAL (VALUES (t.name), (t.short_description), (t.description)) AS f(body)
  WHERE p.market_id = :'market'
  UNION ALL
  SELECT 'product, draft', c.product_id, v.value #>> '{}'
  FROM catalog.product_working_copies c
  CROSS JOIN LATERAL jsonb_path_query(c.content -> 'texts', 'strict $.**') AS v(value)
  WHERE c.market_id = :'market' AND jsonb_typeof(v.value) = 'string'
  UNION ALL
  SELECT CASE o.status WHEN 'published' THEN 'offer, published' ELSE 'offer, not published' END,
         o.id, d.value
  FROM catalog.offers o
  CROSS JOIN LATERAL jsonb_each_text(o.description) AS d
  WHERE o.market_id = :'market' AND o.status <> 'deleted'
), folded AS (
  SELECT place, id,
         regexp_replace(regexp_replace(lower(normalize(body, NFKC)), '[^[:alnum:]]', '', 'g'),
                        '(.)\1+', '\1', 'g') AS body
  FROM texts
)
SELECT f.place,
       count(DISTINCT f.id) AS checked,
       count(DISTINCT f.id) FILTER (
         WHERE EXISTS (SELECT 1 FROM words w WHERE w.word <> '' AND f.body LIKE '%' || w.word || '%')
       ) AS using_a_claim_word
FROM folded f
GROUP BY f.place
ORDER BY f.place;

ROLLBACK;
