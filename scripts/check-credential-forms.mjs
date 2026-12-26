// Credential form guard (docs/modules/identity/notes.md, "Forms with credentials"). Run by
// `pnpm boundaries`, so by `pnpm verify` and CI: a form without a method is sent as GET when the
// person submits it before the page's script runs, and its named fields land in the address: the
// browser history and every access log on the way. So in a file that draws a password, a one-time
// code or an email field, every form says method="post", or hands a server action to `action`
// (React posts that one itself).
//
// The check reads files, not behaviour: a field drawn by another file is not seen, so a review
// still looks at each new sign-in form.
//
// Usage: node scripts/check-credential-forms.mjs [repo-root]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DIRS = [
  'apps/admin/app',
  'apps/agent/app',
  'apps/seller/app',
  'apps/web/app',
  'apps/admin/src',
  'apps/agent/src',
  'apps/seller/src',
  'apps/web/src',
  'packages/ui/src',
];
const SKIP = new Set(['node_modules', '.next', 'dist', 'coverage']);
const CREDENTIAL =
  /\btype=["'](?:password|email)["']|\bautoComplete=["'](?:username|email|one-time-code|current-password|new-password)["']|\bname=["'](?:password|current-password|new-password)["']|<(?:PasswordField|OtpField|CodeBoxes)\b|\buseLinkToken\(/u;

/**
 * The opening tags of the forms in a file, without their comments: a `>` inside braces or quotes
 * does not end a tag, and an apostrophe in a comment opens no quote.
 */
export function formTags(text) {
  const tags = [];
  for (const { index } of text.matchAll(/<form(?=[\s>])/gu)) {
    let tag = '';
    let depth = 0;
    let quote = '';
    for (let at = index; at < text.length; at += 1) {
      const char = text[at];
      if (quote === '') {
        const comment = text.startsWith('//', at) ? '\n' : text.startsWith('/*', at) ? '*/' : null;
        if (comment !== null) {
          const end = text.indexOf(comment, at + 2);
          if (end === -1) break;
          at = end + comment.length - 1;
          tag += ' ';
          continue;
        }
        if (char === '"' || char === "'" || char === '`') quote = char;
        else if (char === '{') depth += 1;
        else if (char === '}') depth -= 1;
      } else if (char === quote) quote = '';
      tag += char;
      if (char === '>' && quote === '' && depth === 0) break;
    }
    tags.push({ tag, line: text.slice(0, index).split('\n').length });
  }
  return tags;
}

// `action` is the name of a server action from useActionState; a path in `action={...}` is a GET.
export const posts = (tag) => /\smethod="post"/u.test(tag) || /\saction=\{action\}/u.test(tag);

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx$/u.test(name) && !/\.spec\.tsx$/u.test(name)) out.push(full);
  }
  return out;
}

export function check(root) {
  const problems = [];
  for (const dir of DIRS) {
    const full = path.join(root, dir);
    if (!existsSync(full)) continue;
    for (const file of walk(full, [])) {
      const text = readFileSync(file, 'utf8');
      if (!CREDENTIAL.test(text)) continue;
      for (const { tag, line } of formTags(text)) {
        if (posts(tag)) continue;
        const rel = path.relative(root, file).split(path.sep).join('/');
        problems.push(`${rel}:${line}: a form next to a credential field needs method="post"`);
      }
    }
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = check(path.resolve(process.argv[2] ?? '.'));
  if (problems.length > 0) {
    console.error(`Credential forms:\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
  console.log('Credential forms: ok');
}
