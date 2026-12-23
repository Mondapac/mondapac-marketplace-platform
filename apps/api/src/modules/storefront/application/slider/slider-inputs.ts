/** The slider a request names; its id is checked by the use case. */
export interface SliderRef {
  readonly id: unknown;
}

/** A change of one slider: its id and the unchecked body. */
export interface SliderChange extends SliderRef {
  readonly body: unknown;
}

/** One slide of a slider's published version. */
export interface SliderSlideRef extends SliderRef {
  readonly slideId: unknown;
}
