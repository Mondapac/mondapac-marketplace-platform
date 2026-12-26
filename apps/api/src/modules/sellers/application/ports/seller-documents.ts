import type { SellerAcceptanceFacade } from '../../../legal';

/**
 * What sellers asks of `legal` (VER-11): the documents a seller accepts with an application, and
 * the record of that acceptance. Each call runs its own unit of work in `legal`, so it is made
 * outside any unit of this module (ADR-0004 decision 5).
 */
export type SellerDocuments = Pick<
  SellerAcceptanceFacade,
  'currentSellerDocuments' | 'acceptSellerDocuments'
>;

/** The record of an acceptance as an admin reads it, under `legal.seller-acceptance.view`. */
export type SellerAcceptanceRecords = Pick<SellerAcceptanceFacade, 'sellerAcceptanceOf'>;
