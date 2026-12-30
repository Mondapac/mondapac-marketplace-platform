import { PageHeader } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { DocumentActions } from '../orders/document-actions.tsx';
import { ANSWERS_HREF, TAX_TOPICS } from './answers-types.ts';

/** One question of the printed list, from the message catalogue. */
interface Question {
  readonly ask: string;
  readonly example: string;
}

/**
 * The questions for the tax adviser, one part per tax topic, with sample amounts and room for the answer.
 * It goes to somebody outside the platform, so it holds no answer and no data of the Market.
 */
export function QuestionList() {
  const t = useTranslations('tax-answers');
  const tq = useTranslations('tax-answers.questions');
  return (
    <div className="flex flex-col gap-4">
      <DocumentActions
        backHref={ANSWERS_HREF}
        backLabel={t('title')}
        printLabel={tq('print')}
        pdfLabel={tq('pdf')}
        fileName="mondapac-tax-adviser-questions"
      />
      <article className="print-only-document mx-auto flex w-full max-w-3xl flex-col gap-6 rounded-lg border border-line bg-surface p-6 text-fg print:max-w-none print:border-0 print:p-0">
        <header className="flex flex-col gap-2">
          <PageHeader title={tq('title')} />
          <p className="m-0">{tq('about')}</p>
          <p className="m-0 text-sm text-fg-muted">{tq('samples')}</p>
        </header>
        <dl className="m-0 grid grid-cols-1 gap-4 sm:grid-cols-2 print:grid-cols-2">
          {(['name', 'number', 'day', 'signature'] as const).map((field) => (
            <div key={field}>
              <dt className="text-sm text-fg-muted">{tq(`fields.${field}`)}</dt>
              <dd className="m-0 h-8 border-b border-line" />
            </div>
          ))}
        </dl>
        {TAX_TOPICS.map((topic, i) => (
          <section
            key={topic}
            className="flex flex-col gap-4 border-t border-line pt-4 print:border-0"
          >
            <h2 className="m-0 break-after-avoid text-lg font-semibold">
              {i + 1}. {t(`topic.${topic}`)}
            </h2>
            <ol className="m-0 flex list-none flex-col gap-5 p-0">
              {(tq.raw(`list.${topic}`) as readonly Question[]).map(({ ask, example }, n) => (
                <li key={ask} className="flex break-inside-avoid flex-col gap-1">
                  <p className="m-0 font-medium">
                    {i + 1}.{n + 1} {ask}
                  </p>
                  <p className="m-0 text-sm">
                    {tq('example')} {example}
                  </p>
                  <p className="m-0 mt-2 h-14 border-b border-line text-sm text-fg-muted">
                    {tq('answer')}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </article>
    </div>
  );
}
