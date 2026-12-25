import { parseId, Temporal } from '@mondapac/shared-kernel';
import {
  isLinkSlug,
  linkCounts,
  orderCountsForLink,
  parseLinkTerms,
  parsePartnerName,
  sourceOf,
} from './campaign-link';

const at = (text: string) => Temporal.Instant.from(text);
const id = <T extends string>(last: string) => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-00000000000${last}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const RUN = {
  status: 'PLANNED',
  startsAt: at('2027-02-01T00:00:00Z'),
  endsAt: at('2027-03-01T00:00:00Z'),
} as const;

describe('campaign links', () => {
  it('takes only short plain addresses', () => {
    for (const good of ['eid', 'eid-2027', 'a1b', 'x'.repeat(40)]) {
      expect([good, isLinkSlug(good)]).toEqual([good, true]);
    }
    for (const bad of [
      'ab',
      'x'.repeat(41),
      'Eid',
      'eid_1',
      '-eid',
      'eid-',
      'a--b',
      'عید',
      '',
      7,
    ]) {
      expect([bad, isLinkSlug(bad)]).toEqual([bad, false]);
    }
  });

  it('opens only a page of our own site, never another host or a private page', () => {
    const accepted = (path: unknown) => parseLinkTerms({ label: 'Bio', path, active: true }).ok;
    for (const good of ['/', '/offers', '/c/bread/', '/search?q=eid+bread&page=2', '/c/n%C3%A2n']) {
      expect([good, accepted(good)]).toEqual([good, true]);
    }
    for (const bad of [
      'offers',
      'https://evil.example/',
      '//evil.example',
      '/\\evil.example',
      '/a//b',
      '/../account',
      '/%2e%2e/account',
      '/%2Fevil.example',
      '/a%5Cb',
      '/a%0d%0ab',
      '/%E0%A4%A',
      '/%ff',
      '/a b',
      '/offers#top',
      '/account',
      '/ACCOUNT/orders',
      '/%61ccount',
      '/checkout',
      '/cart?x=1',
      '/go/eid',
      '/page-preview/abc',
      '/blog-preview',
      '/api/x',
      '/invite/abc',
      `/${'a'.repeat(300)}`,
      '',
      null,
    ]) {
      expect([bad, accepted(bad)]).toEqual([bad, false]);
    }
  });

  it('trims the texts and names every wrong field', () => {
    expect(parseLinkTerms({ label: '  Bio ', path: '/', active: false })).toEqual({
      ok: true,
      value: { label: 'Bio', path: '/', active: false },
    });
    expect(parseLinkTerms({ label: ' ', path: 'x', active: 'yes' })).toEqual({
      ok: false,
      error: [
        { path: 'label', code: 'required' },
        { path: 'path', code: 'value' },
        { path: 'active', code: 'type' },
      ],
    });
    expect(parsePartnerName('Cook\nBook')).toEqual({
      ok: false,
      error: [{ path: 'name', code: 'format' }],
    });
    expect(parsePartnerName('x'.repeat(81)).ok).toBe(false);
  });

  it('counts an opening only while the link is on and its campaign runs', () => {
    const during = at('2027-02-10T00:00:00Z');
    expect(linkCounts({ active: true }, RUN, during)).toBe(true);
    expect(linkCounts({ active: false }, RUN, during)).toBe(false);
    expect(linkCounts({ active: true }, { ...RUN, status: 'DRAFT' }, during)).toBe(false);
    expect(linkCounts({ active: true }, RUN, at('2027-01-31T23:59:59Z'))).toBe(false);
    expect(linkCounts({ active: true }, RUN, at('2027-03-01T00:00:00Z'))).toBe(false);
  });

  it('ties an order to a link for seven days after an opening during the campaign', () => {
    const opened = at('2027-02-28T10:00:00Z');
    const counts = (now: string, openedAt = opened) => orderCountsForLink(RUN, openedAt, at(now));
    // The campaign ended the day after, and the order still counts to the last second.
    expect(counts('2027-03-07T10:00:00Z')).toBe(true);
    expect(counts('2027-03-07T10:00:01Z')).toBe(false);
    // A little clock difference is fine; an opening in the future is not one.
    expect(counts('2027-02-28T09:56:00Z')).toBe(true);
    expect(counts('2027-02-28T09:54:00Z')).toBe(false);
    expect(counts('2027-02-01T01:00:00Z', at('2027-01-31T23:00:00Z'))).toBe(false);
  });

  it('gives an order one source: the typed code, a friend on a first order, then the link', () => {
    const partnerId = id<'CampaignPartner'>('1');
    const linkId = id<'CampaignLink'>('2');
    const byCode = { kind: 'PARTNER_CODE', id: partnerId };
    const byLink = { kind: 'CAMPAIGN_LINK', id: linkId };
    for (const friendInvite of [true, false]) {
      const told = { friendIfFirst: friendInvite };
      expect(sourceOf({ partnerId, linkId, friendInvite })).toEqual({
        source: byCode,
        friendIfFirst: false,
      });
      expect(sourceOf({ partnerId: null, linkId, friendInvite })).toEqual({
        source: byLink,
        ...told,
      });
      expect(sourceOf({ partnerId: null, linkId: null, friendInvite })).toEqual({
        source: null,
        ...told,
      });
    }
  });
});
