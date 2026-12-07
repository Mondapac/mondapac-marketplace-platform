import type { AccessDeclaration } from '../../../platform/authz';
import { SETTINGS_CONTENT_MANAGE, SETTINGS_CONTENT_VIEW } from '../contracts/permissions';

// The access declarations of the admin page Settings > Content > Blocked words (unified blocked
// words phase 3). Reads need `settings.content.view`; every change needs the protected
// `settings.content.manage` and spends a fresh two-step code (`settings.content.change`) in its
// unit. Refused in acting-as.

export type ContentInput = Readonly<Record<string, unknown>>;

export const view = (name: string): AccessDeclaration => ({
  name,
  rule: { kind: 'permissions', allOf: [SETTINGS_CONTENT_VIEW.key] },
});
export const manage = (name: string): AccessDeclaration => ({
  name,
  rule: { kind: 'permissions', allOf: [SETTINGS_CONTENT_MANAGE.key] },
});
