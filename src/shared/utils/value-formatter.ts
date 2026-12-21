/**
 * SmartForm Saver — Value Format Normalization
 *
 * Pure helpers to normalize dates, phone numbers, emails, and postal codes
 * to match the target form element's constraints (`type`, `placeholder`,
 * `maxlength`, `pattern`) without unsafe truncation.
 */

import type { SemanticField } from '../types';

export interface DateParts {
  year: string;
  month: string;
  day: string;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Parse common date string formats into zero-padded `{ year, month, day }`.
 * Supports `YYYY-MM-DD`, `YYYY/MM/DD`, `DD/MM/YYYY`, `DD-MM-YYYY`, and
 * unambiguous `MM/DD/YYYY` / `MM-DD-YYYY`.
 */
export function parseDateParts(raw: string): DateParts | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // ISO: YYYY-MM-DD or YYYY/MM/DD
  let match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(trimmed);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!isValidCalendarDate(year, month, day)) return null;
    return {
      year: String(year).padStart(4, '0'),
      month: String(month).padStart(2, '0'),
      day: String(day).padStart(2, '0'),
    };
  }

  // DD/MM/YYYY, DD-MM-YYYY, or unambiguous MM/DD/YYYY, MM-DD-YYYY
  match = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(trimmed);
  if (match) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const year = Number(match[3]);

    let day: number;
    let month: number;

    if (second > 12 && first <= 12) {
      // Unambiguous MM/DD/YYYY
      month = first;
      day = second;
    } else {
      // Prefer DD/MM/YYYY (common outside US) when unambiguous or ambiguous
      day = first;
      month = second;
    }

    if (!isValidCalendarDate(year, month, day)) return null;
    return {
      year: String(year).padStart(4, '0'),
      month: String(month).padStart(2, '0'),
      day: String(day).padStart(2, '0'),
    };
  }

  return null;
}

/**
 * Format a date string for either a native `<input type="date">` (`YYYY-MM-DD`)
 * or a text input whose placeholder hints at a date order/separator.
 */
export function formatDateForTarget(
  raw: string,
  inputType: string,
  placeholder = '',
): string {
  const parts = parseDateParts(raw);
  if (!parts) return raw.trim();

  if (inputType.toLowerCase() === 'date') {
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  const hint = placeholder.trim().toLowerCase();
  if (/\byyyy[-/]mm[-/]dd\b/.test(hint)) {
    const sep = hint.includes('/') ? '/' : '-';
    return `${parts.year}${sep}${parts.month}${sep}${parts.day}`;
  }
  if (/\bmm[-/]dd[-/]yyyy\b/.test(hint)) {
    const sep = hint.includes('/') ? '/' : '-';
    return `${parts.month}${sep}${parts.day}${sep}${parts.year}`;
  }
  if (/\bdd[-/]mm[-/]yyyy\b/.test(hint)) {
    const sep = hint.includes('/') ? '/' : '-';
    return `${parts.day}${sep}${parts.month}${sep}${parts.year}`;
  }

  return raw.trim();
}

function isDigitOnlyPattern(pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed) return false;
  return /^(?:\^)?(?:\(?\\d|\[0-9\])(?:\{\d+(?:,\d*)?\}|[+*])(?:\))?(?:\$)?$/.test(trimmed);
}

/**
 * Normalize a phone number to satisfy digit-only `pattern` or tight `maxlength`
 * constraints without unsafely truncating digits.
 */
export function formatPhoneForTarget(
  raw: string,
  maxLength: number | null,
  pattern = '',
): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const digitsOnly = trimmed.replace(/\D/g, '');
  const hasMaxLength = typeof maxLength === 'number' && maxLength > 0;

  if (isDigitOnlyPattern(pattern)) {
    if (hasMaxLength && digitsOnly.length > maxLength) {
      return trimmed;
    }
    return digitsOnly;
  }

  if (hasMaxLength && trimmed.length > maxLength && digitsOnly.length <= maxLength) {
    return digitsOnly;
  }

  return trimmed;
}

/** Trim and lowercase email addresses for consistent autofill. */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** Trim and collapse redundant whitespace in postal codes. */
export function normalizePostalCode(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

/**
 * Format a saved value to match the target DOM element's type and constraints.
 */
export function formatValueForElement(
  element: HTMLElement,
  rawValue: string,
  field?: SemanticField,
): string {
  if (!(element instanceof HTMLInputElement)) {
    if (field === 'email') return normalizeEmail(rawValue);
    if (field === 'postal_code') return normalizePostalCode(rawValue);
    return rawValue;
  }

  const inputType = element.type.toLowerCase();
  const placeholder = element.getAttribute('placeholder') ?? '';
  const pattern = element.getAttribute('pattern') ?? '';
  const maxLengthAttr = element.getAttribute('maxlength');
  const maxLength = maxLengthAttr !== null ? Number.parseInt(maxLengthAttr, 10) : null;
  const effectiveMaxLength = maxLength !== null && Number.isFinite(maxLength) && maxLength > 0
    ? maxLength
    : null;

  if (inputType === 'date' || field === 'date_of_birth') {
    return formatDateForTarget(rawValue, inputType, placeholder);
  }

  if (inputType === 'tel' || field === 'phone') {
    return formatPhoneForTarget(rawValue, effectiveMaxLength, pattern);
  }

  if (inputType === 'email' || field === 'email') {
    return normalizeEmail(rawValue);
  }

  if (field === 'postal_code') {
    return normalizePostalCode(rawValue);
  }

  return rawValue.trim();
}
