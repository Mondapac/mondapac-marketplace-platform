import { readMailText, type MailBlock } from '../../../platform/mail/layout/mail-document';
import type { FieldIssue } from '../domain/campaign';
import type { EmailTexts } from '../domain/campaign-email';

// How the texts of a campaign email become the composed plain text of a mail (email standard v1.0,
// section 5), and the check that the standard's layout reads the same parts back out of it.

/** The mail of one language: heading, paragraphs and the one button. */
export function composeEmailText(texts: EmailTexts, url: string): string {
  return [texts.heading, ...texts.paragraphs, `${texts.button}: ${url}`].join('\n\n') + '\n';
}

/** Any page of a site will do: only how the line is read matters. */
const SOME_PAGE = 'https://example.test/go/some-link';

const isParagraph = (block: MailBlock | undefined, text: string): boolean =>
  (block?.kind === 'paragraph' || (block?.kind === 'notice' && block.tone === 'info')) &&
  block.text === text;

/**
 * The texts the mail layout would read as something else than what was written, such as a
 * paragraph "Price: 5 dollars" that becomes a table row, or "--" that begins the footer. Checked
 * part by part, so the admin sees which line to change.
 */
export function layoutIssues(texts: EmailTexts, path: string): readonly FieldIssue[] {
  const issues: FieldIssue[] = [];
  const read = (one: EmailTexts) =>
    readMailText(composeEmailText(one, SOME_PAGE), 'marketing', one.subject);
  const plain = { ...texts, paragraphs: ['Text'] };
  const frame = read(plain);
  if (frame.heading !== texts.heading) issues.push({ path: `${path}.heading`, code: 'layout' });
  const [action, ...more] = frame.actions;
  if (
    action?.label !== texts.button ||
    action.url !== SOME_PAGE ||
    action.note !== undefined ||
    more.length > 0
  ) {
    issues.push({ path: `${path}.button`, code: 'layout' });
  }
  if (issues.length > 0) return issues;
  texts.paragraphs.forEach((paragraph, index) => {
    const doc = read({ ...texts, heading: 'Heading', button: 'Open', paragraphs: [paragraph] });
    const [block, ...others] = doc.blocks;
    const same =
      doc.heading === 'Heading' &&
      others.length === 0 &&
      isParagraph(block, paragraph) &&
      doc.actions.length === 1 &&
      doc.smallPrint.length === 0 &&
      doc.footerLine === null &&
      doc.marketingFooter === null;
    if (!same) issues.push({ path: `${path}.paragraphs.${index}`, code: 'layout' });
  });
  if (issues.length > 0) return issues;
  // Together too: a line may change what the next one is read as (a sign-in code, a list).
  const { blocks } = read(texts);
  const whole =
    blocks.length === texts.paragraphs.length &&
    blocks.every((block, index) => isParagraph(block, texts.paragraphs[index]!));
  return whole ? [] : [{ path: `${path}.paragraphs`, code: 'layout' }];
}
