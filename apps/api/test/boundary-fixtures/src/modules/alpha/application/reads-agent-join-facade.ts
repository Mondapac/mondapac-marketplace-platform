import { IDENTITY_AGENT_JOIN } from '../../identity/contracts/agent-join.facade';

// Violation: only identity and agents' join adapter may import identity's agent join facade.
export const token = IDENTITY_AGENT_JOIN;
