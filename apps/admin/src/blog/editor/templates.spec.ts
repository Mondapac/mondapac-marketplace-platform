import { describe, expect, it } from 'vitest';
import messages from '../../../messages/en.json';
import { contentOf, draftOf } from './editor-model.ts';
import {
  TEMPLATES_BY_KIND,
  TEMPLATE_IDS,
  bodyIsFreshTemplate,
  isTemplateId,
  templateBlocks,
  templateBody,
} from './templates.ts';
import type { ApiContent } from './types.ts';

const words = messages.blog.editor.template as unknown as Record<string, Record<string, string>>;
const text = (key: string): string => {
  const [group, name] = key.split('.') as [string, string];
  const found = words[group]?.[name];
  if (found === undefined) throw new Error(`missing message ${key}`);
  return found;
};
const content = (body: ApiContent['body']): ApiContent => ({
  title: 'T',
  excerpt: '',
  body,
  coverImageId: null,
  coverAlt: null,
  seoTitle: null,
  seoDescription: null,
  authorDisplay: null,
  categoryId: null,
  tagIds: [],
  links: [],
  event: null,
});

describe('new post templates', () => {
  it('offers at least one template for every kind, each with a name and an outline', () => {
    for (const ids of Object.values(TEMPLATES_BY_KIND)) {
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        expect(text(`${id}.name`)).not.toBe('');
        expect(text(`${id}.outline`)).not.toBe('');
      }
    }
    expect(isTemplateId('recipe')).toBe(true);
    expect(isTemplateId('blank')).toBe(false);
    expect(isTemplateId('../x')).toBe(false);
  });

  it('saves only the headings; the empty blocks carry hints and are never saved', () => {
    for (const id of TEMPLATE_IDS) {
      const blocks = templateBlocks(id, text);
      const saved = templateBody(id, text);
      expect(saved.every((block) => block.type === 'heading')).toBe(true);
      const draft = { ...draftOf(content(saved), 'slug'), blocks };
      expect(contentOf(draft).body).toEqual(saved);
      for (const block of blocks) {
        if (block.type === 'product_cards') expect(block.productIds).toEqual([]);
        else if (block.type === 'seller_card') expect(block.sellerId).toBe('');
        else if (block.type !== 'heading' && block.type !== 'image' && block.type !== 'kept') {
          expect(block.hint).toBeTruthy();
        }
      }
    }
  });

  it('lays a recipe out as intro, ingredients, method, product cards and tip', () => {
    expect(templateBlocks('recipe', text).map((block) => block.type)).toEqual([
      'paragraph',
      'heading',
      'list',
      'heading',
      'list',
      'product_cards',
      'tip',
    ]);
  });

  it('lays a seller introduction out with the seller card and product cards (spec sample 5)', () => {
    expect(templateBlocks('seller-intro', text).map((block) => block.type)).toEqual([
      'paragraph',
      'heading',
      'paragraph',
      'seller_card',
      'product_cards',
    ]);
  });

  it('knows a fresh template body from one that was written in', () => {
    const fresh = templateBody('recipe', text);
    expect(bodyIsFreshTemplate('recipe', fresh, text)).toBe(true);
    expect(bodyIsFreshTemplate('recipe', [], text)).toBe(false);
    expect(
      bodyIsFreshTemplate('recipe', [...fresh, { type: 'paragraph', text: 'Hello' }], text),
    ).toBe(false);
  });
});
