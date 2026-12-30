import { ApiProperty } from '@nestjs/swagger';
import { FIXED_LISTS } from '../../../platform/languages/fixed-list-coverage';
import type { LegalSignOffView } from '../application/use-cases/add-legal-sign-off.use-case';
import type { LanguageGateView } from '../application/use-cases/view-language-gate.use-case';
import { GATE_CHECKS, LEGAL_PAGE_STATUSES, LEGAL_PAGES } from '../domain/publish-gate';
import { LANGUAGE_STATES } from '../domain/market-language';

export class GateProgressBody {
  @ApiProperty() done!: number;
  @ApiProperty() total!: number;
}

export class GateCheckBody {
  @ApiProperty({ enum: GATE_CHECKS }) id!: string;
  @ApiProperty() done!: boolean;
  @ApiProperty({
    description: 'False: it is shown, and does not keep the language from being published',
  })
  required!: boolean;
  @ApiProperty({
    type: GateProgressBody,
    nullable: true,
    description:
      'Null for a yes-or-no check (claim words, native review), or fixed lists not counted',
  })
  progress!: GateProgressBody | null;
}

export class FixedListCountBody {
  @ApiProperty({ enum: FIXED_LISTS }) list!: string;
  @ApiProperty() total!: number;
  @ApiProperty() translated!: number;
}

export class LegalSignOffBody {
  @ApiProperty() id!: string;
  @ApiProperty() lawyerName!: string;
  @ApiProperty({ format: 'date', example: '2026-12-01' }) signedOn!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ description: 'Bytes of the approval file' }) fileSize!: number;
}

export class LegalPageBody {
  @ApiProperty({ enum: LEGAL_PAGES }) page!: string;
  @ApiProperty({
    enum: LEGAL_PAGE_STATUSES,
    description: 'Against the newest sign-off, which counts only when every page is signed',
  })
  status!: string;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'The version people read now; null when none is published or it could not be read',
  })
  versionNo!: number | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  publishedAt!: string | null;
}

export class NativeReviewBody {
  @ApiProperty({ format: 'date-time' }) signedAt!: string;
  @ApiProperty({ description: 'The asking admin signed it: they may not publish the language' })
  byYou!: boolean;
}

export class LanguageGateBody {
  @ApiProperty({ example: 'fa' }) language!: string;
  @ApiProperty({ enum: LANGUAGE_STATES }) state!: string;
  @ApiProperty() version!: number;
  @ApiProperty() ready!: boolean;
  @ApiProperty() checksLeft!: number;
  @ApiProperty({ type: [GateCheckBody] }) checks!: GateCheckBody[];
  @ApiProperty({
    type: [FixedListCountBody],
    nullable: true,
    description: 'Null when the fixed lists could not be counted',
  })
  fixedLists!: FixedListCountBody[] | null;
  @ApiProperty({
    type: [LegalPageBody],
    description: 'The legal pages, English in every language: the same for every language',
  })
  legalPages!: LegalPageBody[];
  @ApiProperty({
    type: LegalSignOffBody,
    nullable: true,
    description:
      "The Market's newest lawyer sign-off of them, even one a later change of a page voided",
  })
  legalSignOff!: LegalSignOffBody | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Names the English of the legal pages now, to send back with a sign-off; null while a page ' +
      'is not published',
  })
  legalVersion!: string | null;
  @ApiProperty({ type: NativeReviewBody, nullable: true }) nativeReview!: NativeReviewBody | null;
}

export class AddLegalSignOffRequest {
  @ApiProperty({ description: 'The legalVersion of the gate the admin was shown' })
  legalVersion!: string;
  @ApiProperty({ description: "The lawyer's name, 1 to 120 characters" }) lawyerName!: string;
  @ApiProperty({ format: 'date', description: 'The date on the approval; not in the future' })
  signedOn!: string;
  @ApiProperty({ description: 'The approval file: a PDF of at most 5 MiB, base64' })
  file!: string;
}

export class TurnOffImpactBody {
  @ApiProperty({ example: 'fa' }) language!: string;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Active buyers who keep the language on their profile; null when not counted',
  })
  buyers!: number | null;
}

export class NativeReviewSignedBody {
  @ApiProperty({ format: 'date-time' }) signedAt!: string;
}

export const legalSignOffBody = (view: LegalSignOffView): LegalSignOffBody => ({
  id: view.id,
  lawyerName: view.lawyerName,
  signedOn: view.signedOn.toString(),
  createdAt: view.createdAt.toString(),
  fileSize: view.fileSize,
});

export const languageGateBody = (view: LanguageGateView): LanguageGateBody => ({
  language: view.language,
  state: view.state,
  version: view.version,
  ready: view.ready,
  checksLeft: view.checksLeft,
  checks: view.checks.map((check) => ({
    id: check.id,
    done: check.done,
    required: check.required,
    progress: check.progress === null ? null : { ...check.progress },
  })),
  fixedLists: view.fixedLists === null ? null : view.fixedLists.map((count) => ({ ...count })),
  legalPages: view.legalPages.map((entry) => ({
    page: entry.page,
    status: entry.status,
    versionNo: entry.versionNo,
    publishedAt: entry.publishedAt?.toString() ?? null,
  })),
  legalSignOff: view.legalSignOff === null ? null : legalSignOffBody(view.legalSignOff),
  legalVersion: view.legalVersion,
  nativeReview:
    view.nativeReview === null
      ? null
      : { signedAt: view.nativeReview.signedAt.toString(), byYou: view.nativeReview.byYou },
});
