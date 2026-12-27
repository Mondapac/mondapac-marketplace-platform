# Runbook: email through Amazon SES

Part of [incident-response.md](../incident-response.md). Owner of the AWS steps: Kazem
(devops-engineer). Reviewer: Hassan (security-tester).

**State on 2026-12-27: the code is ready, nothing exists in AWS.** No account, identity, topic or key was
made and no real mail was sent; every check so far used stand-ins. Each step below that touches AWS or
costs money needs the owner's own yes first. Until then every stack sends mail as before, and the switch
in the panel cannot go on.

What the code does: [email-sending.md](../../modules/notifications/email-sending.md).

## Set up AWS (once for each stack, region ap-southeast-2)

1. **Sender domain.** Create the domain identity with Easy DKIM (2048 bits) and a custom MAIL FROM domain.
   Add the records to the DNS, with SPF for the MAIL FROM domain and a DMARC record for the sender domain.
   Wait until both are verified.
2. **Production access.** Ask for it about two weeks before the opening. Until it is given only verified
   addresses get mail.
3. **Topic.** One SNS topic (standard) for bounces and complaints. **Set `SignatureVersion` to `2` before
   anything subscribes**: the platform refuses version 1. Topic policy: only `ses.amazonaws.com` may publish,
   with conditions on `aws:SourceAccount` (this account) and `aws:SourceArn` (the configuration set).
4. **Configuration set.** One event destination to that topic with **Bounce and Complaint only**. Never open or
   click tracking. Override the account's suppression list **off** for this set (suppression reasons:
   none): the platform keeps its own list, which an admin can release. With Amazon's list on, a mail to a
   released address still fails, and the admins get a notice.
5. **IAM user.** A user without console access, used for nothing else, with this policy and no other:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": "ses:SendEmail",
         "Resource": [
           "arn:aws:ses:ap-southeast-2:<account>:identity/<sender domain>",
           "arn:aws:ses:ap-southeast-2:<account>:configuration-set/<set>"
         ],
         "Condition": { "StringEquals": { "ses:FromAddress": "<the Market's sender address>" } }
       }
     ]
   }
   ```

   Prove it before the key goes in the panel: one send from the sender address works, one from another address
   of the domain is denied. One key only; make the second one only to rotate.
   Once the servers have fixed outgoing addresses, add an `aws:SourceIp` condition: a leaked key is then of no use elsewhere.
6. **The server.** Set the values below on every API and worker node and start them. They are all set or
   none; a wrong one stops the start.

   | Setting | Value |
   | --- | --- |
   | `MAIL_SES_EVENTS_TOPIC_ARN` | The topic. It also says which account and region are ours |
   | `MAIL_SES_CONFIGURATION_SET` | The name of the set |
   | `MAIL_BLOCK_HMAC_KEY_K1` | 32 random bytes as base64, from the secret store |

7. **Subscription.** Subscribe `https://<API host>/notifications/mail-events/ses/<Market>` to the topic, one for each
   Market. **Raw message delivery off** (a raw message carries no signature). The platform confirms it by
   itself. Give it this delivery policy, which tries again every minute for 50 minutes (Amazon allows an hour):

   ```json
   {
     "healthyRetryPolicy": {
       "numRetries": 50,
       "minDelayTarget": 60,
       "maxDelayTarget": 60,
       "backoffFunction": "linear"
     }
   }
   ```

   Give it a dead-letter queue: encrypted, kept 4 days at most, with an alarm on its first
   message, because a message holds an address. These endpoints and the queue are the only subscribers;
   never subscribe a mailbox.
8. **The key.** Settings > Connections > Amazon SES. The server must keep saved keys under a KMS key
   (`CONNECTION_KEY_WRAPPER=kms`, [connection-keys-kms.md](connection-keys-kms.md)); a pilot with a key file refuses this one. The test says whose key it is; it does not prove that it may
   send.
9. **The try.** Settings > Email sending > Send test email. Then, with an operator's own test accounts, one mail to each
   of Amazon's simulator addresses for a bounce and a complaint, and look both up on the same page.
10. **Switch it on** on that page, one Market at a time.

## Rotate the access key

Create the second key of the same user, **Replace key** in the panel, send a test email, wait at least 15
seconds (each server reads the key anew within that time), delete the old key in AWS. Every 90 days.

## A leaked access key

1. Delete the key **in AWS** first: only that stops somebody else.
2. Connections > Amazon SES > Remove key > It leaked. Mail through Amazon SES stops, sign-in codes too, until a new key
   is saved. Save the new key right after: in production
   there is no other way for mail yet.
3. In CloudTrail and the SES sending statistics look for mail that is not ours since the leak.
4. Go on with [leaked-secret.md](leaked-secret.md).

## The keys of the marks (`MAIL_BLOCK_HMAC_KEY_K1` to `_K3`)

- To rotate: add the next one, set `MAIL_BLOCK_HMAC_CURRENT_VERSION`, start every node. Keep the old one for 730 days,
  as long as a complaint is kept. A release made with the old key does not hold against a late event stored with the new
  one; release the address again.
- **A lost or removed key drops its blocks:** those addresses get mail again, marketing too. Whoever complained can no longer be
  recognised, so stop marketing before you remove one early.
- A leaked key lets somebody who also has the table test whether an address they know is in it. It gives
  no list of addresses. Rotate it.

## When something is wrong

| Sign | What it means | What to do |
| --- | --- | --- |
| Bell: Amazon's own block list stopped an email | The set does not override the account's list | Step 4 |
| Bell: bounces and complaints no longer reach us | Somebody unsubscribed the endpoint | Step 7. The time in between is lost: look at the queue and the SES console |
| Bell: an email to a colleague bounced | A staff address is wrong or full | Correct it in Admin team, then Send again |
| Log `mail.ses.not-sent`, `mail.transport-unconfigured` | Key, domain, permission or sending limit | `reason` holds Amazon's error name |
| Log `mail.blocks-unreadable` | The table could not be read in time | Marketing waits, other mail goes. Look at the database |
| The webhook answers 403 | A message that is not ours | Nothing is stored. Many of them: check steps 3 and 7 |
| The webhook answers 503 | The certificate or the database could not be reached, or the server is not set up | Amazon tries again by itself |

A bounce rate over 5% or a complaint rate over 0.1% puts the account at risk. Set CloudWatch alarms at 4% and 0.08%.

## Messages in the dead-letter queue

They are lost for the platform: a message older than two hours is refused, so sending it again does nothing, and there is no
button to block an address by hand (FE-20261227-block-address-by-hand). A complaint among them means that somebody who
called us spam still gets marketing. So stop marketing (campaigns, cart reminders, review requests) and keep it off until those
addresses are blocked. An admin cannot take a customer's consent away in the panel either, so today that needs a developer:
build the entry above before the switch goes on for real. Delete the messages afterwards.

## Hosting

The webhook counts requests by the address of the connection. Behind a load balancer that hides it, all direct callers share
one limit and a stranger could crowd out Amazon: check this before the first real event.

## Roll back

Switch Email sending off. Mail goes the way it did before within 15 seconds; in production there is none yet, so then no
mail leaves. Never do it to repair a missing key. Remove the key only after that. The table
may stay: nothing reads it while the switch is off.
