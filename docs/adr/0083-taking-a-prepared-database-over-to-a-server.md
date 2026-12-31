# ADR-0083: Taking a Prepared Database Over to a Server

**Status:** Accepted, 2026-12-31 (owner decision of that day: the trial version is prepared and checked first,
then installed on AWS with its data and its admin account).
**Amends:** the rule "never move a database dump of one stack into another" of
`docs/security/runbooks/subject-keys-kms.md`, for a database prepared on a computer.
**Relates to:** platform-foundations design 4 (subject keys), ADR-0018, ADR-0080.

## Context

- The loader (`scripts/ops-data`) builds the trial version only against a local stack. Its data keys
  (`platform.subject_keys`) are wrapped by the local stand-in, whose key is a constant of the source code.
- A server wraps with AWS KMS and refuses the stand-in, so a restored copy could not open one personal field.
  Nobody could sign in either: the first admin is invited by email, and email is switched on in the panel.

## Decision

1. An operator command, `adopt-local-keys --market <id>`, opens each live key with the stand-in and wraps it
   with the server's key. The data key itself stays, so all sealed fields, password hashes and authenticators
   stay valid without touching another table.
2. It runs only where `SUBJECT_KEY_WRAPPER=kms`. It refuses more than 1000 keys, a database that holds a key
   wrapped by any other key, and one the server was already used with (some keys local, some its own). Each new form is opened and compared before the first write, and all rows are
   written in one transaction. `rewrapped_at` records it, beside the operator line.
3. The stand-in still cannot be a server's wrapping key. Opening its wraps needs no secret, so the command
   gives nobody anything they did not have.
4. Only for prepared data: samples and the first admin. Never for a database with real customers.

## Consequences

- The copy stays readable for whoever holds it, and so do fields sealed later with the same data keys. The
  runbook therefore asks to encrypt the copy, delete it after the installation, and set the admin's password
  and authenticator again on the server.
- Keyed hashes with a server secret (blocked mail addresses, bank accounts, email marks) are not carried over.
  A prepared database has none; keys saved on the Connections page are entered again.

## Alternatives considered

- **Run the loader on the server:** it needs a local mail catcher and the development mode, and its guards
  refuse any other machine on purpose.
- **New data keys during the move:** better against an old copy, but every sealed field of every module must
  be opened and sealed again. Not worth it for sample data; the admin sets the authenticator again.
- **The first admin through a link in the terminal:** solves the sign-in, not the data
  (FE-20261231-first-admin-invite-without-mail stays open for an empty server).
