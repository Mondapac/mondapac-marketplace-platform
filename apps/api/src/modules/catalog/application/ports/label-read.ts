import type { CallContext, Id, Result } from '@mondapac/shared-kernel';

/** Whether the label reader may run for a seller now: `over-budget` is a full AI spend cap. */
export type LabelReadAvailability = 'on' | 'off' | 'over-budget';

/** One reading: the fixed instructions, the photo (a JPEG made again from its pixels), the list. */
export interface LabelReadRequest {
  readonly system: string;
  /** Base64 of the JPEG the image processor wrote (no metadata of the upload survives). */
  readonly photoBase64: string;
  readonly question: string;
  readonly maxOutputTokens: number;
}

export type LabelReadAnswer =
  | { readonly ok: true; readonly text: string }
  | {
      readonly ok: false;
      /**
       * `not-configured`: off at the gateway; `over-budget`: a cap is full; `incomplete`: the model
       * stopped early, refused or answered with something other than text (never used).
       */
      readonly failure: 'not-configured' | 'over-budget' | 'timeout' | 'unavailable' | 'incomplete';
    };

/**
 * The model behind the label reading (diet and allergen plan 8b; DA2 part 5), bound to
 * `platform/ai`'s gateway as the `catalog.label-read` capability (the `vision` task type,
 * seller-scoped: the gateway also checks the seller's own AI switch, SEL-25, the acting-as state,
 * the emergency stop, the capability's switch, the evaluation gate, the caps and the route). One
 * call, no tools (R9). Never called inside a unit of work.
 */
export interface LabelReadModel {
  availability(context: CallContext, sellerId: Id<'Seller'>): Promise<LabelReadAvailability>;
  read(
    context: CallContext,
    sellerId: Id<'Seller'>,
    request: LabelReadRequest,
    timeoutMs: number,
  ): Promise<LabelReadAnswer>;
}

export const LABEL_READ_MODEL = Symbol('CATALOG_LABEL_READ_MODEL');

/**
 * The Market's "Read from label photo" entry method (Allergen data entry page, DA1) through
 * `SettingsFacade.foodDataSettings().labelReadReady`: true only while the method is on, the AI
 * emergency stop is off and the capability's switch is on. A throw is false (fail closed).
 */
export interface LabelReadSwitch {
  ready(context: CallContext): Promise<boolean>;
}

export const LABEL_READ_SWITCH = Symbol('CATALOG_LABEL_READ_SWITCH');

/** Why a label photo was refused before any model call; codes only. */
export type LabelPhotoRefusal =
  | 'file.unsupported-type'
  | 'file.too-large'
  | 'file.too-many-pixels'
  | 'file.too-small'
  | 'file.unreadable'
  | 'file.busy';

/**
 * Decodes a label photo with the upload bounds of the shared image pipeline (type by content,
 * JPEG, PNG or WebP; bounded decode; no animation; orientation applied) and writes it again as one
 * JPEG of at most {@link LABEL_PHOTO_LONGEST_SIDE} px: every metadata block of the upload (EXIF,
 * GPS, ICC, thumbnails) is dropped, so only pixels reach the model. Nothing is stored.
 */
export interface LabelPhotoPreparer {
  prepare(bytes: Buffer): Promise<Result<Buffer, LabelPhotoRefusal>>;
}

/** The longest side of the photo the model gets: enough for small print, bounded in cost. */
export const LABEL_PHOTO_LONGEST_SIDE = 2048;

export const LABEL_PHOTO_PREPARER = Symbol('CATALOG_LABEL_PHOTO_PREPARER');
