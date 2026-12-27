import { CONNECTIONS } from '../../../platform/connections/connections';

// Violation (connections-never-in-domain-or-application): a key is used by the adapter that calls
// the service, never by a use case (ADR-0080).
export const violation = CONNECTIONS;
