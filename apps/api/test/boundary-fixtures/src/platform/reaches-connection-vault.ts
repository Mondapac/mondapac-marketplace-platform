import { ConnectionVault } from './connections/connection-vault';

// Violation (connections-only-through-the-port): another part of the platform opens stored keys itself.
export const violation = ConnectionVault;
