import { describe, expect, it } from 'vitest';
import messages from '../messages/en.json';
import { POLICY_SECTIONS } from '../src/reviews/policy-sections.ts';

// The Review policy page's built-in text (shown until an admin publishes the page in Content ›
// Pages) comes from the message catalogue; a missing key would show as a raw key, so every key
// the page draws is checked here.

describe('review policy words', () => {
  const policy = messages['review-policy'] as unknown as Record<string, Record<string, string>>;

  it('has the thirteen approved sections and every paragraph and list item the page draws', () => {
    expect(POLICY_SECTIONS.map(([key]) => key)).toEqual([
      'who',
      'what',
      'honest',
      'incentives',
      'checks',
      'takedown',
      'photos',
      'sellers',
      'report',
      'helpful',
      'yours',
      'certificates',
      'contact',
    ]);
    for (const [key, blocks] of POLICY_SECTIONS) {
      expect(policy[key]?.title, key).toBeTruthy();
      for (const block of blocks.flat())
        expect(policy[key]?.[block], `${key}.${block}`).toBeTruthy();
    }
    expect(messages['review-policy'].title).toBe('Review policy');
  });

  it('promises what the product does: no hiding of honest reviews, no rewards', () => {
    expect(policy.honest!.p2).toMatch(/never hide or remove a review because it is negative/);
    expect(policy.incentives!.p1).toMatch(/do not give credit, discounts or other rewards/);
  });

  it('says that only a disputed review about illness is hidden while a person checks it', () => {
    expect(policy.sellers!.p4).toMatch(/made someone sick .* we hide it until a person/);
    expect(policy.sellers!.p4).toMatch(/If the review breaks no rule, we show it again/);
    expect(policy.sellers!.p2).toMatch(/A report does not hide the review/);
    // Every other promise about hiding names the exception.
    expect(policy.honest!.p2).toMatch(
      /different for illness: .* made someone sick .* we hide it while/,
    );
    for (const text of [policy.sellers!.p2, policy.report!.p2])
      expect(text).toMatch(/about illness/);
    expect(JSON.stringify(policy)).not.toMatch(/not in use yet/i);
  });

  it('never makes a halal claim: certificates are reviewed by the platform', () => {
    expect(JSON.stringify(policy)).not.toMatch(/halal/iu);
    expect(policy.certificates!.p1).toMatch(/reviewed by the platform/);
  });
});
