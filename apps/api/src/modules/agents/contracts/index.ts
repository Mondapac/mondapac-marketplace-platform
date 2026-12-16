// Public contracts of the agents module (ADR-0045; ADR-0008): the permission catalogue, the
// step-up action, the audit actions and the events. Other modules may import only what this file exports,
// through ../index.ts.
export { AGENTS_CODES_ISSUE, AGENTS_PERMISSIONS } from './permissions';
export { AGENTS_JOIN_CODE_ISSUE_STEP_UP, AGENTS_STEP_UP_ACTIONS } from './step-up';
export { AGENTS_AUDIT_ACTIONS } from '../domain/audit';
// Event definitions are declared in domain/ and re-exported here (ADR-0006 decision 6).
export { AGENTS_EVENTS, AgentJoined } from '../domain/events';
