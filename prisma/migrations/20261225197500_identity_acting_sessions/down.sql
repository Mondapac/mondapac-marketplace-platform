-- Reverses 20261225197500_identity_acting_sessions. Any open "Login as Seller" session ends; the
-- audit log keeps who opened what and why.
SET lock_timeout = '5s';

DROP TABLE "identity"."acting_session_views";
DROP TABLE "identity"."acting_sessions";
