import type { ConnectionService } from '../connection-service';
import { ABN_LOOKUP_CONNECTION } from './abn-lookup';
import {
  CLAUDE_ANTHROPIC_CONNECTION,
  CLAUDE_BEDROCK_CONNECTION,
  MONDAPAC_INTELLIGENCE_CONNECTION,
} from './ai-routes';

/** Every service an admin may keep keys for, in the order the page lists them. */
export const CONNECTION_SERVICES: readonly ConnectionService[] = [
  ABN_LOOKUP_CONNECTION,
  CLAUDE_BEDROCK_CONNECTION,
  CLAUDE_ANTHROPIC_CONNECTION,
  MONDAPAC_INTELLIGENCE_CONNECTION,
];
