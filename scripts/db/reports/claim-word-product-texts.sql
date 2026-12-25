-- Read-only impact report: how many product texts already use the claim words of a certification
-- type that is about to be seeded active (first use: `organic`, config/certification-seed/AU.json).
-- Once the type is live, such a text cannot be saved again without the word being removed; what is
-- published stays published. Changes nothing.
--
-- Run it BEFORE the release that adds the type, with a read-only role on a replica or off-peak:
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
-- Counted: product name, short description, description, attribute values and variant labels; Offer
-- descriptions, also a proposed one. A draft counts its name and descriptions only. Not counted:
-- names of categories, attributes, attribute options, topics and brands; store and blog texts.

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
), revisions AS (
  SELECT 'product, published' AS place, p.id, p.published_revision_id AS revision_id
  FROM catalog.products p
  WHERE p.market_id = :'market' AND p.status = 'published' AND p.published_revision_id IS NOT NULL
  UNION ALL
  SELECT 'product, waiting for review', p.id, p.pending_revision_id
  FROM catalog.products p
  WHERE p.market_id = :'market' AND p.pending_revision_id IS NOT NULL
), texts AS (
  SELECT r.place, r.id, f.body
  FROM revisions r
  JOIN catalog.product_revision_texts t
    ON t.market_id = :'market' AND t.revision_id = r.revision_id
  CROSS JOIN LATERAL (VALUES (t.name), (t.short_description), (t.description)) AS f(body)
  UNION ALL
  SELECT r.place, r.id, v.value #>> '{}'
  FROM revisions r
  JOIN catalog.product_revisions pr ON pr.market_id = :'market' AND pr.id = r.revision_id
  CROSS JOIN LATERAL jsonb_path_query(pr.attribute_values, 'strict $.**') AS v(value)
  WHERE jsonb_typeof(v.value) = 'string'
  UNION ALL
  SELECT r.place, r.id, l.value
  FROM revisions r
  JOIN catalog.product_revision_variants pv
    ON pv.market_id = :'market' AND pv.revision_id = r.revision_id
  CROSS JOIN LATERAL jsonb_each_text(pv.labels) AS l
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
  UNION ALL
  SELECT 'offer change, waiting for review', c.offer_id, d.value
  FROM catalog.offer_pending_changes c
  CROSS JOIN LATERAL jsonb_each_text(c.proposed_description) AS d
  WHERE c.market_id = :'market' AND c.status = 'pending'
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
