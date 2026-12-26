// The mails about the points program (marketing plan R20 and PR 6.7) as typed parts (email texts plan
// PR 0.3). Data only: this file may import types and nothing else (mail-parts.ts says why). A text here
// changes only with the owner's OK.
import type { MailPhrase, MailTexts } from '../mail-parts';

/**
 * The rows, one for each thing that gets worse. `points-change-mail.ts` (`notifications`) picks and
 * fills them; the translators have them as `notifications.points-change.<row>`.
 */
const POINTS_CHANGE_ROWS = {
  everyone: 'All buyers',
  except: 'All buyers except {plans}',
  'older-plan': 'An older plan',
  'older-plans': 'older plans',
  below: '{who}, orders under {to}',
  from: '{who}, orders of {from} or more',
  between: '{who}, orders of {from} or more and under {to}',
  rate: '{who}: {after} points for every {unit} instead of {before}',
  'rate-one': '{who}: 1 point for every {unit} instead of {before}',
  coupon: '{amount} off',
  'coupon-over': '{amount} off over {least}',
  delivery: 'Free delivery',
  'delivery-over': 'Free delivery over {least}',
  credit: '{amount} of store credit',
  plan: '{months} months of {plan}',
  'plan-one': '1 month of {plan}',
  removed: '{reward}: no longer offered',
  dearer: '{reward}: {after} points instead of {before}',
  becomes: '{after} instead of {before}',
  days: '{reward}: use it within {after} days instead of {before}',
  month: '{reward}: at most {after} times a month',
  'month-one': '{reward}: at most once a month',
  year: '{reward}: at most {after} times a year',
  'year-one': '{reward}: at most once a year',
  deliveries: '{reward}: free deliveries a month: {after}',
  'deliveries-plan': '{reward}: free deliveries as in the plan',
  life: 'Points end after {after} months without a purchase instead of {before}',
  'life-one': 'Points end after 1 month without a purchase instead of {before}',
} as const;
export type PointsChangeRow = keyof typeof POINTS_CHANGE_ROWS;

/** The `{points}` and the `{months}` of the reminder that points end. */
const POINTS_ENDING_ROWS = {
  points: '{count} {name} points',
  'points-one': '1 {name} point',
  months: '{count} months',
  'months-one': '1 month',
} as const;

/** A row must keep every value it names. */
const phrase = ([id, text]: readonly [string, string]): MailPhrase => {
  const slots = [...text.matchAll(/\{(\w+)\}/gu)].map(([, slot]) => slot!);
  return { id, text, slots: { allowed: slots, required: slots } };
};
const named = (...slots: readonly string[]) => ({ allowed: slots, required: slots });

export const MAIL_PARTS = {
  'notifications.points-change': {
    family: 'account',
    parts: [
      {
        id: 'subject',
        type: 'subject',
        name: 'Subject',
        text: 'Your {name} points will change',
        lock: null,
        slots: named('name'),
      },
      {
        id: 'heading',
        type: 'heading',
        name: 'Heading',
        text: 'Your {name} points will change',
        lock: null,
        slots: named('name'),
      },
      {
        id: 'opening',
        type: 'paragraph',
        name: 'Opening text',
        text: 'Some rules of {name} change on {day}. This is what changes for you:',
        lock: null,
        slots: named('name', 'day'),
        rows: 'rows',
        // Without it the rows would go too.
        keep: true,
      },
      {
        id: 'until-then',
        type: 'info',
        name: 'Until the change',
        text: 'Until then nothing changes. You can use your points as before.',
        lock: 'condition',
      },
      {
        id: 'button',
        type: 'button',
        name: 'Button',
        text: 'See your points',
        value: 'pointsUrl',
        lock: null,
      },
      {
        id: 'button-note',
        type: 'button-note',
        name: 'Sign-in note',
        text: 'you will be asked to sign in',
        lock: 'shared',
      },
    ],
    phrases: Object.entries(POINTS_CHANGE_ROWS).map(phrase),
    samples: {
      name: 'Mondapoint',
      day: '26 February 2027',
      rows: 'Gold: 1.75 points for every $1.00 instead of 2\n$5.00 off over $40.00: 600 points instead of 500',
      pointsUrl: 'https://www.mondapac.com.au/account/rewards',
    },
  },
  'notifications.points-ending': {
    family: 'account',
    parts: [
      {
        id: 'subject',
        type: 'subject',
        name: 'Subject',
        text: 'Your {name} points end on {day}',
        lock: null,
        slots: named('name', 'day'),
      },
      {
        id: 'heading',
        type: 'heading',
        name: 'Heading',
        text: 'Your {name} points end on {day}',
        lock: null,
        slots: named('name', 'day'),
      },
      {
        id: 'opening',
        type: 'paragraph',
        name: 'What ends and when',
        text: 'You have {points}. They end at the end of {day}. Points end after {months} without an order.',
        lock: 'condition',
        slots: named('points', 'day', 'months'),
      },
      {
        id: 'keep-them',
        type: 'paragraph',
        name: 'How to keep them',
        text: 'You keep them if you place and pay for an order by then. If you have enough points, you can also use them for a reward.',
        lock: 'condition',
      },
      {
        id: 'button',
        type: 'button',
        name: 'Button',
        text: 'See your points',
        value: 'pointsUrl',
        lock: null,
      },
      {
        id: 'button-note',
        type: 'button-note',
        name: 'Sign-in note',
        text: 'you will be asked to sign in',
        lock: 'shared',
      },
    ],
    phrases: Object.entries(POINTS_ENDING_ROWS).map(phrase),
    samples: {
      name: 'Mondapoint',
      points: '1,240 Mondapoint points',
      day: '12 March 2027',
      months: '12 months',
      pointsUrl: 'https://www.mondapac.com.au/account/rewards',
    },
  },
} as const satisfies Readonly<Record<string, MailTexts>>;
