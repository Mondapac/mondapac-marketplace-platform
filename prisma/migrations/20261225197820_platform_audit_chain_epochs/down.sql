SET lock_timeout = '5s';

-- An opened epoch is evidence, and the older version cannot read a chain that has one: it would report every
-- seal of the epoch as unknown and stop. Going back is refused then; restore a backup or go forward.
DO $$
BEGIN
  IF EXISTS (SELECT FROM "platform"."audit_chain_epochs") THEN
    RAISE EXCEPTION 'platform.audit_chain_epochs has rows: this migration cannot be taken back'
      USING ERRCODE = 'restrict_violation';
  END IF;
END;
$$;

REVOKE INSERT ON TABLE "platform"."audit_chain_epochs", "platform"."audit_chain_checkpoint" FROM "mondapac_operator";
REVOKE SELECT ON TABLE "platform"."audit_chain_epochs" FROM "mondapac_app";

ALTER TABLE "platform"."audit_chain_checkpoint"
  DROP CONSTRAINT "audit_chain_checkpoint_chain_seq_check",
  ADD CONSTRAINT "audit_chain_checkpoint_chain_seq_check" CHECK ("chain_seq" >= 1);

DROP TABLE "platform"."audit_chain_epochs";
