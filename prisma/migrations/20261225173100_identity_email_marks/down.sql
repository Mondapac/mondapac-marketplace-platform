-- Reverses 20261225173100_identity_email_marks. The marks are lost for good: a person whose account
-- was erased can get a welcome or friend reward again.
SET lock_timeout = '5s';

DROP TABLE "identity"."email_marks";
