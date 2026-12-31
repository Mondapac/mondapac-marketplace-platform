// Runs for every page, in the build and in `dev`: prepares its tables (scripts/lib/tables.mjs) and
// marks the icons that take the place of a bullet (scripts/lib/lead-icons.mjs), and makes each picture
// a link to its file (scripts/lib/link-pictures.mjs). In a page that reads from right to left it keeps
// the order of amounts and labels (scripts/lib/number-direction.mjs).
import { defineMiddleware } from 'astro:middleware';
import { markLeadIcons } from '../scripts/lib/lead-icons.mjs';
import { linkPictures } from '../scripts/lib/link-pictures.mjs';
import { keepLabels, keepNumbers } from '../scripts/lib/number-direction.mjs';
import { labelTables } from '../scripts/lib/tables.mjs';

export const onRequest = defineMiddleware(async (_context, next) => {
  const response = await next();
  if (!response.headers.get('content-type')?.startsWith('text/html')) return response;
  const html = keepLabels(
    keepNumbers(linkPictures(markLeadIcons(labelTables(await response.text())))),
  );
  return new Response(html, response);
});
