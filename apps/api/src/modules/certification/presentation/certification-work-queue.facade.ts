import type { CallContext } from '@mondapac/shared-kernel';
import type { WorkQueueCountQuery } from '../../../platform/work-queue/work-queue-count';
import type { CountSellerCertificateReviews } from '../application/use-cases/count-seller-certificate-reviews.use-case';
import type { CountProductCertificateReviews } from '../application/use-cases/count-product-certificate-reviews.use-case';
import type { CountExpiringCertificates } from '../application/use-cases/count-expiring-certificates.use-case';
import type { ListCertificatesEnding } from '../application/use-cases/list-certificates-ending.use-case';
import type { ComingUpQuery } from '../../../platform/work-queue/coming-up';
import type { CertificationWorkQueueFacade, ExpiringCertificatesQuery } from '../contracts';

/** Passes the caller's `CallContext` unchanged to each use case, so the gate runs. */
export class CertificationWorkQueueFacadeImplementation implements CertificationWorkQueueFacade {
  constructor(
    private readonly sellerCertificatesUseCase: CountSellerCertificateReviews,
    private readonly productCertificatesUseCase: CountProductCertificateReviews,
    private readonly expiringCertificatesUseCase: CountExpiringCertificates,
    private readonly certificatesEndingUseCase: ListCertificatesEnding,
  ) {}

  certificatesEnding(context: CallContext, query: ComingUpQuery) {
    return this.certificatesEndingUseCase.execute(context, query);
  }

  sellerCertificates(context: CallContext, query: WorkQueueCountQuery) {
    return this.sellerCertificatesUseCase.execute(context, query);
  }

  productCertificates(context: CallContext, query: WorkQueueCountQuery) {
    return this.productCertificatesUseCase.execute(context, query);
  }

  expiringCertificates(context: CallContext, query: ExpiringCertificatesQuery) {
    return this.expiringCertificatesUseCase.execute(context, query);
  }
}
