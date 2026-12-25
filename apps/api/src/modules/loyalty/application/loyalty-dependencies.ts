import type { Clock } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { PointsRepository } from './ports/points.repository';

export interface LoyaltyDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly points: PointsRepository;
  readonly clock: Clock;
}
