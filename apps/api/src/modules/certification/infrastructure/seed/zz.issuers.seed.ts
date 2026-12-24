import type { SeededIssuerList } from '../../application/ports/issuer-seed';

/** The synthetic Market's starting issuers: one type of its own set, made-up names. */
export const ZZ_CERTIFICATION_ISSUERS: readonly SeededIssuerList[] = [
  {
    typeCode: 'qorvane',
    issuers: [
      { key: 'qorvane-board', displayName: 'Qorvane Board' },
      { key: 'northern-qorvane-council', displayName: 'Northern Qorvane Council' },
    ],
  },
];
