'use client';

import { Button, Icon } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { exactTag, matchTags, similarTags, type TagOption } from './tag-model.ts';

/** What creating a tag answered: the new tag, or the message key of why it was refused. */
export type CreateTagResult =
  { readonly ok: true; readonly tag: TagOption } | { readonly ok: false; readonly reason: string };

/** A row of the list: an existing tag, or "Create tag “…”". */
type Row = { readonly kind: 'tag'; readonly tag: TagOption } | { readonly kind: 'create' };

/**
 * The tags of a post: the picked ones as removable chips, then a text field that searches the tags
 * (WAI-ARIA combobox with a listbox: arrows move, Enter picks, Escape closes the list and keeps the
 * text, Backspace in an empty field removes the last chip). With `onCreate` the list ends with
 * "Create tag" for a name no tag has; when a tag looks like it, the field first offers "Use … instead".
 */
export function TagCombobox({
  tags,
  value,
  max,
  disabled,
  onChange,
  onCreate,
}: {
  readonly tags: readonly TagOption[];
  /** The picked tag ids, in order. */
  readonly value: readonly string[];
  readonly max: number;
  readonly disabled: boolean;
  readonly onChange: (next: readonly string[]) => void;
  /** Present when the session may create a tag. */
  readonly onCreate?: ((name: string) => Promise<CreateTagResult>) | undefined;
}) {
  const t = useTranslations('blog.editor.tags');
  const id = useId();
  const listId = `${id}-list`;
  const helpId = `${id}-help`;
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  /** The name about to be created while similar tags are shown. */
  const [confirm, setConfirm] = useState<{
    readonly name: string;
    /** Similar tags not on the post yet: each can be used instead. */
    readonly similar: readonly TagOption[];
    /** Similar tags the post already has. */
    readonly onPost: readonly TagOption[];
  } | null>(null);
  const [creating, setCreating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const full = value.length >= max;
  const picked = value
    .map((tagId) => tags.find((tag) => tag.id === tagId))
    .filter((tag): tag is TagOption => tag !== undefined);
  const name = text.trim();
  const matches = full ? [] : matchTags(tags, value, text);
  const exact = exactTag(tags, name);
  /** The typed name is a tag the post already has. */
  const alreadyOn = exact !== null && value.includes(exact.id) ? exact : null;
  const canCreate = onCreate !== undefined && !full && name !== '' && exact === null;
  const rows: Row[] = [
    ...matches.map((tag): Row => ({ kind: 'tag', tag })),
    ...(canCreate ? [{ kind: 'create' } as const] : []),
  ];
  const shown = open && !disabled && (rows.length > 0 || full || name !== '');
  const optionId = (index: number) => `${id}-opt-${index}`;

  function reset() {
    setText('');
    setActive(-1);
    setConfirm(null);
    setProblem(null);
  }

  function pick(tag: TagOption) {
    if (value.includes(tag.id) || full) return;
    onChange([...value, tag.id]);
    reset();
    input.current?.focus();
  }

  async function create(newName: string) {
    if (onCreate === undefined || creating) return;
    setCreating(true);
    setProblem(null);
    const result = await onCreate(newName);
    setCreating(false);
    if (result.ok) {
      onChange([...value, result.tag.id]);
      reset();
      setOpen(false);
      input.current?.focus();
      return;
    }
    setConfirm(null);
    setProblem(result.reason);
  }

  function choose(row: Row) {
    if (row.kind === 'tag') {
      pick(row.tag);
      return;
    }
    const all = similarTags(tags, name);
    const similar = all.filter((tag) => !value.includes(tag.id));
    const onPost = all.filter((tag) => value.includes(tag.id));
    setOpen(false);
    if (all.length > 0) setConfirm({ name, similar, onPost });
    else void create(name);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      if (rows.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current) => (current + step + rows.length) % rows.length);
      return;
    }
    if (event.key === 'Enter') {
      // Enter never sends the editor's form from here.
      event.preventDefault();
      const row = active >= 0 ? rows[active] : undefined;
      if (row !== undefined) choose(row);
      else if (exact !== null && !value.includes(exact.id)) pick(exact);
      else if (canCreate) choose({ kind: 'create' });
      return;
    }
    if (event.key === 'Escape') {
      if (open) {
        // Closes the list only; the text stays.
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        setActive(-1);
      }
      return;
    }
    if (event.key === 'Backspace' && text === '' && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={`${id}-input`} className="text-sm font-medium text-fg">
        {t('label', { count: value.length, max })}
      </label>
      <div
        className={`relative flex min-h-(--mp-size-control) flex-wrap items-center gap-1 rounded-md border border-line-input bg-surface px-2 py-1 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-focus ${disabled ? 'opacity-60' : ''}`}
      >
        {picked.map((tag) => (
          <span
            key={tag.id}
            className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted ps-2 text-sm text-fg"
          >
            <span className="truncate">{tag.name}</span>
            <button
              type="button"
              disabled={disabled}
              aria-label={t('remove', { name: tag.name })}
              onClick={() => {
                onChange(value.filter((tagId) => tagId !== tag.id));
                input.current?.focus();
              }}
              className="inline-flex size-6 items-center justify-center rounded-md text-icon hover:bg-line pointer-coarse:size-10"
            >
              <Icon name="x" />
            </button>
          </span>
        ))}
        <input
          ref={input}
          id={`${id}-input`}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={shown}
          aria-controls={shown ? listId : undefined}
          aria-activedescendant={shown && active >= 0 ? optionId(active) : undefined}
          aria-describedby={helpId}
          autoComplete="off"
          disabled={disabled || creating}
          value={text}
          placeholder={full ? undefined : t('placeholder')}
          onChange={(event) => {
            setText(event.target.value);
            setOpen(true);
            setActive(-1);
            setConfirm(null);
            setProblem(null);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          className="min-h-9 min-w-32 flex-1 border-0 bg-transparent px-1 text-fg placeholder:text-fg-muted"
          // The frame around the chips draws the focus ring (the global :focus-visible wins over a class).
          style={{ outline: 'none' }}
        />
        {shown ? (
          <ul
            id={listId}
            role="listbox"
            aria-label={t('list')}
            className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-md border border-line bg-surface py-1 shadow-(--mp-shadow-elevation-floating)"
          >
            {full ? (
              <li role="presentation" className="px-3 py-2 text-sm text-fg-muted">
                {t('full', { max })}
              </li>
            ) : null}
            {!full && alreadyOn !== null ? (
              <li role="presentation" className="px-3 py-2 text-sm text-fg-muted">
                {t('already-on', { name: alreadyOn.name })}
              </li>
            ) : null}
            {!full && rows.length === 0 && alreadyOn === null ? (
              <li role="presentation" className="px-3 py-2 text-sm text-fg-muted">
                {t('no-match')}
              </li>
            ) : null}
            {rows.map((row, index) => (
              <li
                key={row.kind === 'tag' ? row.tag.id : 'create'}
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                // A press on a row must not blur the field first (the list would close).
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(row)}
                className={`flex min-h-11 cursor-pointer items-center gap-2 px-3 text-sm ${index === active ? 'bg-muted' : ''} ${row.kind === 'create' ? 'border-t border-line font-medium text-link' : 'text-fg'}`}
              >
                {row.kind === 'tag' ? (
                  row.tag.name
                ) : (
                  <>
                    <Icon name="plus" />
                    {t('create', { name })}
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {/* The keys are for a keyboard: a phone does not show them. */}
      <p id={helpId} className="hidden text-sm text-fg-muted md:block">
        {onCreate === undefined ? t('help') : t('help-create')}
      </p>
      {confirm === null ? null : (
        <div
          role="group"
          aria-label={t('similar-title')}
          className="flex flex-col gap-2 rounded-md border border-attention-border bg-attention-bg p-3"
        >
          <p role="status" className="text-sm text-fg">
            {confirm.similar.length > 0
              ? t('similar', {
                  name: confirm.name,
                  similar: confirm.similar.map((tag) => tag.name).join(', '),
                })
              : null}
            {confirm.similar.length > 0 && confirm.onPost.length > 0 ? ' ' : null}
            {confirm.onPost.length > 0
              ? t('similar-on-post', {
                  name: confirm.name,
                  similar: confirm.onPost.map((tag) => tag.name).join(', '),
                })
              : null}
          </p>
          <div className="flex flex-wrap gap-2">
            {confirm.similar.map((tag) => (
              <Button key={tag.id} variant="secondary" onClick={() => pick(tag)}>
                {t('use-instead', { name: tag.name })}
              </Button>
            ))}
            <Button
              variant="secondary"
              loading={creating}
              disabled={creating}
              onClick={() => void create(confirm.name)}
            >
              {t('create-anyway', { name: confirm.name })}
            </Button>
          </div>
        </div>
      )}
      {problem === null ? null : (
        <p role="alert" className="text-sm text-critical-fg">
          {t(problem)}
        </p>
      )}
    </div>
  );
}
