import { defineEvent, eventField } from '@mondapac/shared-kernel';
import { MAIL_TEXT_ACTIONS, MAIL_TEXT_CHANGE_KINDS } from './mail-text';

/**
 * The text in force of a mail changed: an admin published one, or the mail went back to the code's text.
 * The aggregate is the row of the text; a reader asks for the mail and its words. The version of the aggregate also rises with a
 * draft, so a reader goes by the revision, which has no gaps. Events come in any order.
 */
export const MailTextChangedEvent = defineEvent({
  type: 'notifications.mail-text-changed.v1',
  aggregateType: 'mail-text',
  payload: {
    revision: eventField.integer(),
    action: eventField.enumOf(MAIL_TEXT_ACTIONS),
    changeKind: eventField.enumOf(MAIL_TEXT_CHANGE_KINDS),
  },
});

/**
 * Every edited text was taken out of force at once. Each mail has its own event beside this one. `text`
 * at `revision` is one of them: its history says who did it, which an event never does.
 */
export const MailTextsReturnedEvent = defineEvent({
  type: 'notifications.mail-texts-returned.v1',
  aggregateType: 'mail-texts-return',
  payload: {
    mails: eventField.integer(),
    text: eventField.id(),
    revision: eventField.integer(),
  },
});

export const NOTIFICATIONS_EVENTS = [MailTextChangedEvent, MailTextsReturnedEvent] as const;
