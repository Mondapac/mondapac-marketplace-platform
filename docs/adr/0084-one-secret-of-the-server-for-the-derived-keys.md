# ADR-0084: One secret of the server for the derived keys

Status: Accepted (31 December 2026)

## Context

- Eight places (cart, catalog, certification, identity's throttle, inventory, notifications, sellers and the
  platform's rate limit) hash with a secret of the server: counters of attempts, lookup indexes of business
  and certificate numbers, email codes, unsubscribe links.
- Each had only a local stand-in, a constant of the source code that refuses to start outside development and
  test. "Where the deployed secret lives" was left open until the first server (K1). So the API could not start
  with `NODE_ENV=production` at all.

## Decision

1. One variable, `STACK_SECRET`: 32 random bytes in hex. It is required when `NODE_ENV` is production, checked
   at start-up with the rest of the configuration, and never logged.
2. Each owner gets its own 32 bytes with HKDF-SHA-256 and a fixed name (`deployedStackSecret`). No owner sees
   the root, and one owner's secret tells nothing about another's. A name is never changed or reused.
3. The stand-ins stay for development and test, with the same refusal as before.
4. The value lives in `.env.production` on the server, with the other secrets there, and in the password
   manager. It is not part of a backup.

## Consequences

- It has no version, so it is not rotated. A new value is safe but not free:
  - links in mails already sent stop working: unsubscribe, "stop reminders" of an unfinished application, and
    confirming or leaving the waiting list of an area. These are ways to say no, so after a change somebody must
    take such requests by hand until the old mails no longer matter;
  - lookup indexes no longer match: a business number, a certificate number, an uploaded certificate file or an
    address on a waiting list that is already known is not recognised as a repeat until it is saved again;
  - work with a code in between starts again (email codes, seller sign-up, authenticator set-up, confirming a
    credit), as do the counters of attempts, and the random draw of offers and foods to check changes.
  After a leak that is the right price.
- The same goes for a prepared database (ADR-0083): the numbers of its sample sellers were indexed with the
  stand-in, so the server does not recognise them as repeats. They are samples.
- The published `dev-only-` example values of the other keys are refused in production too.
- Secrets that already have their own versioned variable keep it (payments, mail blocks, agents, email marks,
  code pepper).

## Alternatives considered

- **Eight variables:** eight chances to leave one out or to copy one twice, with no gain, because all of them would
  stand in the same file.
- **Derive them from KMS:** a call to AWS at every start and a second use of the wrapping key, for keys that
  protect no personal data by themselves.
