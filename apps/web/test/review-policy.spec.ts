import { describe, expect, it } from 'vitest';
import messages from '../messages/en.json';

// The Review policy page draws its six sections from the message catalogue; a missing key would
// show as a raw key on the page, so each is checked here.

const SECTIONS = ['who', 'honest', 'incentives', 'moderation', 'sellers', 'yours'] as const;

describe('review policy words', () => {
  it('has a title and a body for every section the page draws', () => {
    const policy = messages['review-policy'] as Record<string, unknown>;
    for (const key of SECTIONS) {
      const section = policy[key] as { title?: string; body?: string };
      expect(section.title, key).toBeTruthy();
      expect(section.body, key).toBeTruthy();
    }
    expect(policy.title).toBe('Review policy');
  });

  it('promises what the product does: no hiding of honest reviews, no rewards', () => {
    const policy = messages['review-policy'];
    expect(policy.honest.body).toMatch(/never hide or remove a review because it is negative/);
    expect(policy.incentives.body).toMatch(/do not give credit, discounts or other rewards/);
  });
});
