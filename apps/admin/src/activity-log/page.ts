// Where the Activity page is and who may open it, apart from types.ts: other pages link to it, and a
// page is sent the texts of every file it reads (docs/design/panel-messages.md).

export const VIEW_PERMISSION = 'security.audit-log.view';
export const ACTIVITY_PATH = '/security/activity';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (text: string): boolean => UUID.test(text);
