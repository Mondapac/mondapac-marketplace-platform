import { docsSchema } from '@astrojs/starlight/schema';
import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { contentPatterns, readAudience } from '../audience.mjs';
import { pageFields } from './page-fields.mjs';

export const collections = {
  docs: defineCollection({
    loader: glob({ base: './src/content/docs', pattern: contentPatterns(readAudience()) }),
    schema: docsSchema({ extend: pageFields }),
  }),
};
