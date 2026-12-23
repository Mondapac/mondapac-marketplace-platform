'use client';

import { Banner, Button, Dialog, RadioGroup, Select, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import {
  API_BLOG_POSTS,
  API_BLOG_TAXONOMY,
  BLOG_PATH,
  POST_KINDS,
  postPath,
  type PostKind,
} from '../types.ts';
import { categoryChoices, type CategoryChoice } from './category-options.ts';
import { editorProblemOf, type EditorProblem } from './editor-errors.ts';
import { TEMPLATES_BY_KIND, templateBody, type StartFrom } from './templates.ts';
import { LIMITS, type PostDetail, type Taxonomy } from './types.ts';

/** The categories of the Category field: loading, read, or not readable (the field is left out). */
type Categories = 'loading' | 'failed' | readonly CategoryChoice[];

/**
 * The state and the create of a new post: type, title, an optional category and the template to
 * start from. The draft is created at once (the template's headings with it) and the editor opens
 * on it; the editor lays the template's empty blocks, with their hints, around those headings.
 */
function useNewPost(csrfToken: string, active: boolean) {
  const locale = useLocale();
  const tt = useTranslations('blog.editor.template');
  const [kind, setKind] = useState<PostKind>('product');
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [start, setStart] = useState<StartFrom>(TEMPLATES_BY_KIND.product[0] ?? 'blank');
  const [categories, setCategories] = useState<Categories>('loading');
  const [problem, setProblem] = useState<EditorProblem | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    if (!active) return;
    let live = true;
    void callApi<Taxonomy>('GET', API_BLOG_TAXONOMY).then((result) => {
      if (!live) return;
      setCategories(result.ok ? categoryChoices(result.body.categories, locale) : 'failed');
    });
    return () => {
      live = false;
    };
  }, [active, locale]);

  const chooseKind = useCallback((next: PostKind) => {
    setKind(next);
    setStart(TEMPLATES_BY_KIND[next][0] ?? 'blank');
  }, []);

  const reset = useCallback(() => {
    setKind('product');
    setTitle('');
    setCategoryId('');
    setStart(TEMPLATES_BY_KIND.product[0] ?? 'blank');
    setProblem(null);
  }, []);

  async function create() {
    if (busy.current) return;
    if (title.trim() === '') {
      setProblem({
        key: 'blog.editor.error.title-required',
        reload: false,
        fields: [],
        findings: [],
      });
      return;
    }
    busy.current = true;
    setPending(true);
    setProblem(null);
    const body = start === 'blank' ? [] : templateBody(start, (key) => tt(key));
    const result = await callApi<PostDetail>(
      'POST',
      API_BLOG_POSTS,
      {
        kind,
        content: {
          title: title.trim(),
          excerpt: '',
          body,
          ...(categoryId === '' ? {} : { categoryId }),
        },
      },
      csrfToken,
    );
    if (result.ok) {
      const query = start === 'blank' ? '' : `?start=${start}`;
      window.location.assign(`${postPath(result.body.id)}${query}`);
      return;
    }
    busy.current = false;
    setPending(false);
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(editorProblemOf(result.failure));
  }

  return {
    kind,
    chooseKind,
    title,
    setTitle,
    categoryId,
    setCategoryId,
    start,
    setStart,
    categories,
    problem,
    pending,
    create,
    reset,
  };
}

type NewPost = ReturnType<typeof useNewPost>;

/** The fields of a new post, the same in the dialog and on the page. */
function NewPostFields({ state }: { readonly state: NewPost }) {
  const t = useTranslations('blog.editor');
  const tc = useTranslations('blog');
  const tt = useTranslations('blog.editor.template');
  const id = useId();
  const { kind, pending, categories } = state;
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium text-fg">{t('new.type')}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {POST_KINDS.map((value) => {
            const inputId = `${id}-kind-${value}`;
            const on = kind === value;
            return (
              <label
                key={value}
                htmlFor={inputId}
                className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-focus ${on ? 'border-accent bg-selected' : 'border-line bg-surface'}`}
              >
                <input
                  id={inputId}
                  type="radio"
                  name={`${id}-kind`}
                  value={value}
                  checked={on}
                  disabled={pending}
                  // The card is the click target; the name alone names the radio.
                  aria-labelledby={`${inputId}-name`}
                  aria-describedby={`${inputId}-help`}
                  className="mt-0.5 size-5 shrink-0 accent-accent"
                  onChange={() => state.chooseKind(value)}
                />
                <span className="flex flex-col">
                  <span id={`${inputId}-name`} className="font-medium text-fg">
                    {tc(`kind.${value}`)}
                  </span>
                  <span id={`${inputId}-help`} className="text-sm text-fg-muted">
                    {t(`new.kind-help.${value}`)}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <TextField
        label={t('field.title')}
        value={state.title}
        maxLength={LIMITS.title}
        disabled={pending}
        autoComplete="off"
        onChange={(event) => state.setTitle(event.target.value)}
      />
      {categories === 'failed' ? (
        <p className="text-sm text-fg-muted">{t('new.categories-failed')}</p>
      ) : (
        <Select
          label={t('new.category')}
          value={state.categoryId}
          disabled={pending || categories === 'loading'}
          options={[
            { value: '', label: t('field.none') },
            ...(categories === 'loading' ? [] : categories),
          ]}
          onChange={(event) => state.setCategoryId(event.target.value)}
        />
      )}
      <RadioGroup
        legend={t('new.start-from')}
        name={`${id}-start`}
        value={state.start}
        disabled={pending}
        options={[
          ...TEMPLATES_BY_KIND[kind].map((template) => ({
            value: template,
            label: tt(`${template}.name`),
            help: tt(`${template}.outline`),
          })),
          { value: 'blank', label: tt('blank.name'), help: tt('blank.outline') },
        ]}
        onChange={(value) => state.setStart(value as StartFrom)}
      />
      {state.problem === null ? null : (
        <Banner tone="critical">
          <span>{t(state.problem.key.replace('blog.editor.', ''))}</span>
        </Banner>
      )}
    </div>
  );
}

/**
 * The start of a post on its own page (a direct link to /content/blog/new): the same fields as
 * the New post dialog of the list.
 */
export function NewPostForm({ csrfToken }: { readonly csrfToken: string }) {
  const t = useTranslations('blog.editor');
  const state = useNewPost(csrfToken, true);
  return (
    <form
      className="flex max-w-xl flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void state.create();
      }}
    >
      <NewPostFields state={state} />
      <div className="flex gap-2">
        <Button type="submit" loading={state.pending} disabled={state.pending}>
          {t('new.create')}
        </Button>
        <a
          className="inline-flex items-center px-3 font-medium text-link underline"
          href={BLOG_PATH}
        >
          {t('new.cancel')}
        </a>
      </div>
    </form>
  );
}

/** The list's New post button and its dialog (blog upgrade spec, sample 5). */
export function NewPostButton({ csrfToken }: { readonly csrfToken: string }) {
  const t = useTranslations('blog.editor');
  const tb = useTranslations('blog');
  const [open, setOpen] = useState(false);
  const state = useNewPost(csrfToken, open);
  const close = () => {
    if (state.pending) return;
    setOpen(false);
    state.reset();
  };
  return (
    <>
      <Button onClick={() => setOpen(true)}>{tb('new')}</Button>
      <Dialog
        open={open}
        title={t('new.title')}
        size="form"
        onClose={close}
        actions={
          <>
            <Button variant="secondary" disabled={state.pending} onClick={close}>
              {t('new.cancel')}
            </Button>
            <Button
              loading={state.pending}
              disabled={state.pending}
              onClick={() => void state.create()}
            >
              {t('new.create')}
            </Button>
          </>
        }
      >
        {open ? (
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void state.create();
            }}
          >
            <NewPostFields state={state} />
          </form>
        ) : null}
      </Dialog>
    </>
  );
}
