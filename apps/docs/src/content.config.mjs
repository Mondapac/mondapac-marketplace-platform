import { i18nLoader } from '@astrojs/starlight/loaders';
import { docsSchema, i18nSchema } from '@astrojs/starlight/schema';
import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { contentPatterns, readAudience } from '../audience.mjs';
import { pageFields } from './page-fields.mjs';

export const collections = {
  docs: defineCollection({
    loader: glob({ base: './src/content/docs', pattern: contentPatterns(readAudience()) }),
    schema: docsSchema({ extend: pageFields }),
  }),
  // The words of the search in the languages for which Starlight has none.
  i18n: defineCollection({ loader: i18nLoader(), schema: i18nSchema() }),
};
