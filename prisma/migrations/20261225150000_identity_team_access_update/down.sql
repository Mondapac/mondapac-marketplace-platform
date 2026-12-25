-- Reverses 20261225150000_identity_team_access_update: the grants, then the two tables. The
-- owners' confirmations are lost; members fall back to the roles' original keys.
REVOKE SELECT, INSERT ON TABLE "identity"."seller_team_access" FROM "mondapac_app";
REVOKE SELECT, INSERT, DELETE ON TABLE "identity"."role_access_additions" FROM "mondapac_app";
DROP TABLE "identity"."seller_team_access";
DROP TABLE "identity"."role_access_additions";
