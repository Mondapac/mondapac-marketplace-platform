import { MAIL_TEXT_ALERT_KEY } from '../../src/modules/identity/application/use-cases/mail-text-alert.use-case';
import { NOTIFICATIONS_MAIL_TEXT_PUBLISH } from '../../src/modules/notifications/contracts/permissions';

// identity does not import notifications, so the key whose holders are told that the text of an email
// changed (email texts plan PR 1.1) is written in identity. A renamed key in notifications would
// otherwise leave the mail with no recipients.
describe('the key of the mail about a changed email text', () => {
  it('is the protected publish permission of notifications, a platform (admin) key', () => {
    expect(MAIL_TEXT_ALERT_KEY).toBe(NOTIFICATIONS_MAIL_TEXT_PUBLISH.key);
    expect(NOTIFICATIONS_MAIL_TEXT_PUBLISH.scope).toBe('platform');
    expect(NOTIFICATIONS_MAIL_TEXT_PUBLISH.protected).toBe(true);
  });
});
