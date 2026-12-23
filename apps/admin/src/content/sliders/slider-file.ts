import type { SliderDocument } from './slider-types.ts';

// A slider file (slider PR 4.2): how a slider is copied to another Market. An admin signs in to one
// Market's panel at a time, so the slider leaves one panel as a file and comes into the other with
// Create slider › From a slider file. The API checks the document like any draft; the file is only
// a carrier, never trusted.

const FORMAT = 'mondapac-slider';
const VERSION = 1;
/** The API takes a document of at most 64 KiB; the file adds its name and a few keys. */
export const SLIDER_FILE_MAX_BYTES = 80 * 1024;

export interface SliderFile {
  readonly name: string;
  readonly document: SliderDocument;
}

/** The file's text: the slider's name and its saved draft. */
export const sliderFileText = (file: SliderFile): string =>
  `${JSON.stringify({ format: FORMAT, version: VERSION, name: file.name, document: file.document }, null, 2)}\n`;

/** A file name that every system takes: letters, digits and dashes of the slider's name. */
export function sliderFileName(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .toLowerCase()
    .slice(0, 60);
  return `${base === '' ? 'slider' : base}.slider.json`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The slider in a file's text, or null when it is not a slider file. Only the outer shape is
 * looked at here; the API checks every part of the document.
 */
export function readSliderFile(text: string): SliderFile | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed['format'] !== FORMAT || parsed['version'] !== VERSION) {
    return null;
  }
  const { name, document } = parsed;
  if (typeof name !== 'string' || !isRecord(document) || !Array.isArray(document['slides'])) {
    return null;
  }
  return { name, document: document as unknown as SliderDocument };
}

/** Saves the file through the browser's download. */
export function downloadSliderFile(file: SliderFile): void {
  const blob = new Blob([sliderFileText(file)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = window.document.createElement('a');
  link.href = url;
  link.download = sliderFileName(file.name);
  window.document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
