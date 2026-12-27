import { ADVISER_TOPICS_FACADE } from '../../tax/contracts/adviser-topics.contract';

// Violation: pricing may call tax, but reads no topic.
export const token = ADVISER_TOPICS_FACADE;
