import type { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import type { MessageLimits } from '../application/ports/message-limits';

/** {@link MessageLimits} on the platform's shared counters, classes `assistant-message` and
 * `assistant-photo`. */
export class SubjectMessageLimits implements MessageLimits {
  constructor(private readonly counters: SubjectRateLimits) {}

  count(subject: string) {
    return this.counters.count('assistant-message', subject);
  }

  countPhoto(subject: string) {
    return this.counters.count('assistant-photo', subject);
  }
}
