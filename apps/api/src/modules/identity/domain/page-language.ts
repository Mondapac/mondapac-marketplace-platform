/**
 * The languages a page of the buyer site may name when a visitor asks for a mail (email texts plan PR
 * 1.4): the codes of the `languages` registry, which identity may not import (ADR-0018 decision 4);
 * test/contracts/event-catalogue.contract.spec.ts checks that they match. Which of them the Market
 * publishes is asked when the mail is written.
 */
export const PAGE_LANGUAGES = [
  'en',
  'fa',
  'ar',
  'zh',
  'hi',
  'ru',
  'it',
  'fil',
  'ms',
  'de',
  'el',
  'ko',
  'ja',
] as const;
export type PageLanguage = (typeof PAGE_LANGUAGES)[number];

/** The code as a page language, or null for anything else. */
export const pageLanguageOf = (value: unknown): PageLanguage | null =>
  PAGE_LANGUAGES.find((code) => code === value) ?? null;
