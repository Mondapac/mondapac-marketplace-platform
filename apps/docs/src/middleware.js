// Runs for every page, in the build and in `dev`: prepares its tables (scripts/lib/tables.mjs).
import { defineMiddleware } from 'astro:middleware';
import { labelTables } from '../scripts/lib/tables.mjs';

export const onRequest = defineMiddleware(async (_context, next) => {
  const response = await next();
  if (!response.headers.get('content-type')?.startsWith('text/html')) return response;
  return new Response(labelTables(await response.text()), response);
});
