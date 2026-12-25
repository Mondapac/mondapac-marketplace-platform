import {
  accreditationNumberIn,
  approvalMode,
  approveTypeCreation,
  changeReasonIn,
  closeProposal,
  deactivateType,
  expertApprovalIn,
  issuerNameIn,
  issuerNameKey,
  isLiveTypeStatus,
  newTypeCodeIn,
  MAX_CHANGE_REASON_LENGTH,
  PROPOSAL_SUBJECTS,
  reactivateType,
  requestTypeReactivation,
  selfApprovalSubject,
  type ApprovableProposal,
} from './registry';

// The registry rules of certification slice 12 (design 3.5, 3.6, 3.7, 7.6; H1): issuer fields,
// the optional change reason, type deactivation and reactivation, and the closing of a pending
// relaxation proposal (approve by a second admin, reject by another admin, withdraw by its
// proposer). Pure: no Market, no clock.

const A = '01990000-0000-7000-8000-00000000a001';
const B = '01990000-0000-7000-8000-00000000a002';

const pending = (overrides: Partial<ApprovableProposal> = {}): ApprovableProposal => ({
  state: 'pending',
  subject: 'type-reactivation',
  proposerAccountId: A,
  ...overrides,
});
/** The Market's rule "New certificate types need a second admin". */
const ON = { secondAdminRequired: true };
const OFF = { secondAdminRequired: false };
const code = (r: { ok: boolean; error?: { code: string } }) => (r.ok ? null : r.error!.code);

describe('issuer fields', () => {
  it('keys a display name by NFKC, case and inner whitespace, so look-alike entries collide', () => {
    expect(issuerNameKey('  Halal   Authority ')).toBe('halal authority');
    expect(issuerNameKey('ＨＡＬＡＬ Authority')).toBe(issuerNameKey('halal authority'));
    expect(issuerNameKey('Halal Authority')).toBe('halal authority');
    expect(issuerNameKey('Halal Authority')).not.toBe(issuerNameKey('Halal Authority 2'));
  });

  it('accepts a trimmed one-line name of 1 to 200 characters, nothing hidden', () => {
    expect(issuerNameIn(' Halal Authority ')).toEqual({ ok: true, value: 'Halal Authority' });
    expect(issuerNameIn('').ok).toBe(false);
    expect(issuerNameIn(undefined)).toEqual({ ok: false, code: 'required' });
    expect(issuerNameIn(12)).toEqual({ ok: false, code: 'type' });
    expect(issuerNameIn('a'.repeat(201))).toEqual({ ok: false, code: 'too-long' });
    expect(issuerNameIn('Halal\nAuthority')).toEqual({ ok: false, code: 'invalid-character' });
    expect(issuerNameIn('Halal‮Authority')).toEqual({ ok: false, code: 'invalid-character' });
    expect(issuerNameIn('<b>x</b>')).toEqual({ ok: false, code: 'invalid-character' });
  });

  it('takes an optional accreditation number of at most 64 characters', () => {
    expect(accreditationNumberIn(undefined)).toEqual({ ok: true, value: null });
    expect(accreditationNumberIn(null)).toEqual({ ok: true, value: null });
    expect(accreditationNumberIn(' ACC-1 ')).toEqual({ ok: true, value: 'ACC-1' });
    expect(accreditationNumberIn('x'.repeat(65))).toEqual({ ok: false, code: 'too-long' });
    expect(accreditationNumberIn('a\tb')).toEqual({ ok: false, code: 'invalid-character' });
  });

  it('needs both parts of an expert approval, each bounded plain text', () => {
    expect(expertApprovalIn({ confirmedBy: ' Expert ', reference: ' DOC-1 ' })).toEqual({
      ok: true,
      value: { confirmedBy: 'Expert', reference: 'DOC-1' },
    });
    expect(expertApprovalIn(undefined)).toEqual({ ok: false, path: '', code: 'required' });
    expect(expertApprovalIn('x')).toEqual({ ok: false, path: '', code: 'type' });
    expect(expertApprovalIn({ confirmedBy: '', reference: 'DOC' })).toEqual({
      ok: false,
      path: 'confirmedBy',
      code: 'required',
    });
    expect(expertApprovalIn({ confirmedBy: 'E', reference: 'r'.repeat(301) })).toEqual({
      ok: false,
      path: 'reference',
      code: 'too-long',
    });
    expect(expertApprovalIn({ confirmedBy: 'E', reference: 'R', extra: 1 })).toEqual({
      ok: false,
      path: 'extra',
      code: 'unknown-field',
    });
  });
});

describe('change reason (design 3.7, Q-C9)', () => {
  it('is optional plain text of at most 500 characters; newlines allowed, hidden ones not', () => {
    expect(changeReasonIn(undefined)).toEqual({ ok: true, value: null });
    expect(changeReasonIn('   ')).toEqual({ ok: true, value: null });
    expect(changeReasonIn(' Tightened after review.\nSee minutes. ')).toEqual({
      ok: true,
      value: 'Tightened after review.\nSee minutes.',
    });
    expect(changeReasonIn('r'.repeat(MAX_CHANGE_REASON_LENGTH)).ok).toBe(true);
    expect(changeReasonIn('r'.repeat(MAX_CHANGE_REASON_LENGTH + 1))).toEqual({
      ok: false,
      code: 'too-long',
    });
    expect(changeReasonIn('a⁦b')).toEqual({ ok: false, code: 'invalid-character' });
    expect(changeReasonIn(5)).toEqual({ ok: false, code: 'type' });
  });
});

describe('type status (design 3.6; CERT-03)', () => {
  it('deactivates an active type at once and refuses an inactive one', () => {
    expect(deactivateType('active')).toEqual({ ok: true, value: 'inactive' });
    expect(code(deactivateType('inactive'))).toBe('type.already-inactive');
  });

  it('reactivates only through a proposal approved by a second admin (H1)', () => {
    expect(code(requestTypeReactivation('active'))).toBe('type.already-active');
    expect(requestTypeReactivation('inactive')).toEqual({ ok: true, value: true });
    expect(code(reactivateType('active', pending(), B, ON))).toBe('type.already-active');
    expect(code(reactivateType('inactive', pending(), A, ON))).toBe('review.second-admin-required');
    expect(code(reactivateType('inactive', pending({ state: 'withdrawn' }), B, ON))).toBe(
      'review.proposal-closed',
    );
    expect(reactivateType('inactive', pending(), B, ON)).toEqual({
      ok: true,
      value: 'second-admin',
    });
  });
});

describe('closing a pending proposal (design 7.6; H1)', () => {
  it('approve: a second admin only; never the proposer, in any case or spacing', () => {
    expect(closeProposal(pending(), 'approve', B)).toEqual({ ok: true, value: 'approved' });
    expect(code(closeProposal(pending(), 'approve', A))).toBe('review.second-admin-required');
    expect(code(closeProposal(pending(), 'approve', ` ${A.toUpperCase()} `))).toBe(
      'review.second-admin-required',
    );
    expect(code(closeProposal(pending(), 'approve', ''))).toBe('review.second-admin-required');
  });

  it('reject: another admin, never the proposer', () => {
    expect(closeProposal(pending(), 'reject', B)).toEqual({ ok: true, value: 'rejected' });
    expect(code(closeProposal(pending(), 'reject', A))).toBe('review.proposer-cannot-reject');
  });

  it('withdraw: the proposer only', () => {
    expect(closeProposal(pending(), 'withdraw', A)).toEqual({ ok: true, value: 'withdrawn' });
    expect(code(closeProposal(pending(), 'withdraw', B))).toBe('review.not-proposer');
  });

  it('a decided proposal is frozen for every action', () => {
    for (const state of ['approved', 'rejected', 'withdrawn', 'superseded'] as const) {
      for (const action of ['approve', 'reject', 'withdraw'] as const) {
        expect(code(closeProposal(pending({ state }), action, B))).toBe('review.proposal-closed');
      }
    }
  });
});

describe('a new type (FE-091)', () => {
  it('takes a code of the pattern that is not a seed code', () => {
    expect(newTypeCodeIn('organic', ['halal'])).toEqual({ ok: true, value: 'organic' });
    expect(newTypeCodeIn('halal', ['halal'])).toEqual({ ok: false, code: 'type.code-reserved' });
    expect(newTypeCodeIn(undefined, [])).toEqual({ ok: false, code: 'required' });
    expect(newTypeCodeIn(7, [])).toEqual({ ok: false, code: 'type' });
    for (const bad of ['O', 'Organic', '9lives', 'a'.repeat(33), 'or ganic']) {
      expect(newTypeCodeIn(bad, [])).toEqual({ ok: false, code: 'format' });
    }
  });

  it('is approved by a second admin only while proposed', () => {
    expect(approveTypeCreation('proposed', pending(), B, ON)).toEqual({
      ok: true,
      value: 'second-admin',
    });
    expect(code(approveTypeCreation('proposed', pending(), A, ON))).toBe(
      'review.second-admin-required',
    );
    expect(code(approveTypeCreation('active', pending(), B, ON))).toBe('type.not-proposed');
    for (const closed of ['rejected', 'withdrawn'] as const) {
      expect(code(approveTypeCreation(closed, pending(), B, ON))).toBe('type.proposal-closed');
    }
  });

  it('counts only active and inactive types as live', () => {
    const all = ['proposed', 'active', 'inactive', 'rejected', 'withdrawn'];
    expect(all.filter(isLiveTypeStatus)).toEqual(['active', 'inactive']);
  });
});

describe('one admin approves their own type (owner decision 24 Dec 2026)', () => {
  it('only a new type or a type reactivation, and only while the rule is off', () => {
    for (const subject of PROPOSAL_SUBJECTS) {
      const own = pending({ subject });
      expect(code(approvalMode(own, A, ON))).toBe('review.second-admin-required');
      const off = approvalMode(own, A, OFF);
      if (subject === 'type-creation' || subject === 'type-reactivation') {
        expect(off).toEqual({ ok: true, value: 'single-admin' });
      } else {
        expect(code(off)).toBe('review.second-admin-required');
      }
      // Another admin is a second admin whatever the rule says.
      expect(approvalMode(own, B, OFF)).toEqual({ ok: true, value: 'second-admin' });
    }
  });

  it('keeps every other refusal while the rule is off', () => {
    const own = pending({ subject: 'type-creation' });
    expect(approveTypeCreation('proposed', own, A, OFF)).toEqual({
      ok: true,
      value: 'single-admin',
    });
    expect(code(approveTypeCreation('active', own, A, OFF))).toBe('type.not-proposed');
    expect(code(approveTypeCreation('withdrawn', own, A, OFF))).toBe('type.proposal-closed');
    expect(reactivateType('inactive', pending(), A, OFF)).toEqual({
      ok: true,
      value: 'single-admin',
    });
    expect(code(reactivateType('active', pending(), A, OFF))).toBe('type.already-active');
    for (const state of ['approved', 'rejected', 'withdrawn', 'superseded'] as const) {
      expect(code(approvalMode(pending({ state }), A, OFF))).toBe('review.proposal-closed');
    }
    // An actor without an id is nobody's proposer, and the proposer still cannot reject.
    expect(code(approvalMode(pending({ proposerAccountId: '' }), '', OFF))).toBe(
      'review.second-admin-required',
    );
    expect(code(closeProposal(own, 'reject', A))).toBe('review.proposer-cannot-reject');
  });

  it('names the type, the proposal and its version as what a code is given for', () => {
    const subject = selfApprovalSubject({ id: B, subjectId: A, version: 1 });
    expect(subject).toBe(`${A}:${B}:1`);
    expect(subject).not.toBe(selfApprovalSubject({ id: B, subjectId: A, version: 2 }));
    // The longest version still fits identity's rule for a subject.
    expect(selfApprovalSubject({ id: B, subjectId: A, version: 2_147_483_646 })).toMatch(
      /^[a-z0-9][a-z0-9._:-]{0,127}$/,
    );
  });
});
