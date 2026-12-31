#!/usr/bin/env node
// The state of the translated pages.
//
//   node scripts/translations.mjs                 names the pages that are missing or behind
//   node scripts/translations.mjs --mark a.md ..  after you corrected a translation: writes the
//                                                 fingerprint of today's English page into it
import { readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { TRANSLATED_FOLDERS } from '../audience.mjs';
import { TRANSLATIONS } from '../src/i18n.mjs';
import { readPages } from './lib/pages.mjs';
import { CONTENT } from './lib/repo.mjs';
import { compareTranslations, englishPage, fingerprint } from './lib/translations.mjs';

export const stateOf = (language, pages = readPages()) =>
  compareTranslations({
    pages,
    translated: readPages(CONTENT, language),
    language,
    folders: TRANSLATED_FOLDERS,
  });

/** The text of a page with a new fingerprint in its front matter. */
export const marked = (text, print) =>
  /^english: .*$/m.test(text)
    ? text.replace(/^english: .*$/m, `english: '${print}'`)
    : text.replace(/^(---\r?\ntitle: .*\r?\ndescription: .*\r?\n)/, `$1english: '${print}'\n`);

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    options: { mark: { type: 'boolean' } },
    allowPositionals: true,
  });
  if (values.mark) {
    for (const file of positionals.map((one) => resolve(process.env.INIT_CWD ?? '.', one))) {
      const [language, ...rest] = relative(CONTENT, file).split(/[\\/]/);
      const slug = rest.join('/').replace(/\.mdx?$/, '');
      const english = TRANSLATIONS.includes(language) && englishPage(`/${slug}/`, CONTENT);
      if (!english) throw new Error(`${file} is not the translation of a page`);
      writeFileSync(file, marked(readFileSync(file, 'utf8'), fingerprint(english)));
    }
  } else {
    for (const language of TRANSLATIONS) {
      const { problems, behind, missing } = stateOf(language);
      const show = (title, lines) => {
        console.log(`${language}: ${lines.length} ${title}`);
        for (const line of lines) console.log(`  ${line}`);
      };
      show('page(s) with a problem', problems);
      show('page(s) behind the English one', behind);
      show('page(s) not translated yet', missing);
    }
  }
}
