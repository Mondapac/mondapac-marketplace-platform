import { ConnectionVault } from '../../../platform/connections/connection-vault';

// Violation (connections-only-through-the-port): a module reads the key of an outside service
// through the port, never from the vault, the store or the live snapshot (ADR-0080).
export const violation = ConnectionVault;
