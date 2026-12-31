SET lock_timeout = '5s';

REVOKE INSERT ON TABLE "platform"."audit_log_seal", "platform"."audit_chain_checkpoint" FROM "mondapac_worker";
GRANT INSERT ON TABLE "platform"."audit_log_seal", "platform"."audit_chain_checkpoint" TO "mondapac_app";
