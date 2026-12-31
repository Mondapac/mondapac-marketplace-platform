import { z } from 'astro/zod';

/** The fields every page has besides Starlight's own. docs: developers/working/write-a-page. */
export const pageFields = z.object({
  /** The day somebody last compared the page with the platform. */
  reviewed: z.coerce.date().optional(),
  /** Code the page describes: paths, globs, or a part of a JSON file (`file.json#orders`). */
  sources: z.array(z.string()).optional(),
  /** What the page covers: `seller:/orders`, `admin:/brands`, `web:/cart`, `module:wallet`. */
  covers: z.array(z.string()).optional(),
  /** A feature that is built but switched off. The page explains it in full. */
  offByDefault: z
    .object({
      /** The name of the switch, as the panel or the configuration shows it. */
      switch: z.string(),
      /** Where the switch is. Shown to the team only. */
      where: z.string(),
      /** What must be ready before it goes on. Shown to the team only. */
      before: z.array(z.string()).default([]),
    })
    .optional(),
  /** Translations only: the fingerprint of the English page it was made from (scripts/translations.mjs). */
  english: z.string().optional(),
  /** Made by scripts/generate.mjs. */
  generated: z.boolean().default(false),
});
