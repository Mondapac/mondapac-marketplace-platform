import { serverGet } from '../server/server-fetch.ts';
import { API_BRAND_LANGUAGES, type BrandLanguage } from './types.ts';

/** The Market's languages for brand texts, or null when they cannot be read (the page asks again). */
export async function readBrandLanguages(): Promise<readonly BrandLanguage[] | null> {
  const read = await serverGet<{ readonly languages: readonly BrandLanguage[] }>(
    API_BRAND_LANGUAGES,
  );
  return read.kind === 'ok' ? read.body.languages : null;
}
