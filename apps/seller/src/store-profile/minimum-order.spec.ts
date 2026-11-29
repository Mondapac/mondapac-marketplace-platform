import { describe, expect, it } from 'vitest';
import { exampleText, fieldText, moneyText, parseAmount } from './minimum-order.ts';

const MAX = 1_000_000_00;

describe('the minimum order amount', () => {
  it('reads the typed text as minor units by the currency exponent', () => {
    expect(parseAmount('50', 'en-AU', 'AUD', MAX)).toBe(5000);
    expect(parseAmount('50.5', 'en-AU', 'AUD', MAX)).toBe(5050);
    expect(parseAmount('1,250.75', 'en-AU', 'AUD', MAX)).toBe(125075);
    expect(parseAmount('500', 'en-AU', 'JPY', MAX)).toBe(500);
  });

  it('accepts Persian and Arabic-Indic digits', () => {
    expect(parseAmount('۵۰٫۲۵', 'fa-IR', 'AUD', MAX)).toBe(5025);
    expect(parseAmount('٥٠', 'en-AU', 'AUD', MAX)).toBe(5000);
  });

  it('treats empty text as no minimum and refuses everything else that is not an amount', () => {
    expect(parseAmount('  ', 'en-AU', 'AUD', MAX)).toBe('empty');
    for (const bad of [
      '1,5',
      '12,34.50',
      'abc',
      '0',
      '0.00',
      '-5',
      '5.123',
      '1.2.3',
      '.',
      '5 dollars',
    ]) {
      expect(parseAmount(bad, 'en-AU', 'AUD', MAX)).toBe('invalid');
    }
    expect(parseAmount('500', 'en-AU', 'JPY', 400)).toBe('invalid');
    expect(parseAmount('1000000.01', 'en-AU', 'AUD', MAX)).toBe('invalid');
  });

  it('shows a saved value in the field without grouping, and as money elsewhere', () => {
    expect(fieldText(125075, 'en-AU', 'AUD')).toBe('1250.75');
    expect(moneyText(5000, 'en-AU', 'AUD')).toMatch(/50\.00/);
    expect(exampleText('en-AU', 'AUD')).toBe('50.00');
  });
});
