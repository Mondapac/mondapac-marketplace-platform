import type { BrandFormState, FieldName } from './brand-form.ts';

/** What every tab of the brand page gets from the page: the form, its setter and its mistakes. */
export interface BrandTabProps {
  readonly form: BrandFormState;
  readonly set: <K extends keyof BrandFormState>(name: K, value: BrandFormState[K]) => void;
  /** The message of a field's mistake, or undefined. */
  readonly errorOf: (name: FieldName) => string | undefined;
  /** The caller may change the brand (holds `catalog.brand.edit`, the brand is not archived). */
  readonly editable: boolean;
}
