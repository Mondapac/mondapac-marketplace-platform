/**
 * The address of the pilot's one admin account, from PILOT_ADMIN_EMAIL: checked before anything is
 * deleted and again by the loader. It is a person's own address, so it is never in the repository.
 */
export function pilotAdminEmail(value) {
  const email = (value ?? '').trim();
  if (!/^[A-Za-z0-9._+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(email))
    throw new Error('PILOT_ADMIN_EMAIL is not set to an email address (the one admin account).');
  return email;
}
