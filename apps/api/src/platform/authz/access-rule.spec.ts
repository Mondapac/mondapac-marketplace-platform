import { ACCESS_RULE_KINDS, checkAccessDeclaration } from './access-rule';

// ADR-0018 decision 4 as amended by ADR-0045 decision 6: the rule `agent-self`.
describe('checkAccessDeclaration and the rule agent-self (ADR-0045 decision 6)', () => {
  it('lists agent-self among the closed rule kinds', () => {
    expect(ACCESS_RULE_KINDS).toEqual([
      'permissions',
      'anonymous',
      'own-resources',
      'system',
      'agent-self',
    ]);
  });

  it('accepts an agent-self declaration with no other field', () => {
    const declaration = { name: 'agents.view-own-profile', rule: { kind: 'agent-self' } };

    expect(checkAccessDeclaration(declaration)).toEqual({ ok: true, value: declaration });
  });

  it.each(['allow', 'deny'])(
    'refuses whenSellerNotApproved %s on agent-self: an agent is not seller-side',
    (state) => {
      expect(
        checkAccessDeclaration({
          name: 'agents.view-own-profile',
          rule: { kind: 'agent-self' },
          whenSellerNotApproved: state,
        }),
      ).toEqual({ ok: false, error: { code: 'seller-state-not-applicable' } });
    },
  );

  it('refuses keys on agent-self', () => {
    expect(
      checkAccessDeclaration({
        name: 'agents.view-own-profile',
        rule: { kind: 'agent-self', allOf: ['agents.agent.view'] },
      }),
    ).toEqual({ ok: false, error: { code: 'rule-unknown-field' } });
  });
});
