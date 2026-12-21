import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  formatDateForTarget,
  formatPhoneForTarget,
  formatValueForElement,
  normalizeEmail,
  normalizePostalCode,
  parseDateParts,
} from '../shared/utils/value-formatter';
import { fillEntireForm } from '../content/autofill';

describe('Value format normalization', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.stubGlobal('CSS', { escape: (s: string) => s });
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('parses valid dates and rejects impossible calendar dates', () => {
    expect(parseDateParts('2004-09-15')).toEqual({ year: '2004', month: '09', day: '15' });
    expect(parseDateParts('15/09/2004')).toEqual({ year: '2004', month: '09', day: '15' });
    expect(parseDateParts('15-09-2004')).toEqual({ year: '2004', month: '09', day: '15' });
    expect(parseDateParts('09/25/2004')).toEqual({ year: '2004', month: '09', day: '25' });
    expect(parseDateParts('2004-02-30')).toBeNull();
    expect(parseDateParts('13/40/2004')).toBeNull();
    expect(parseDateParts('not-a-date')).toBeNull();
  });

  it('formats dates for native date inputs and placeholder-hinted text inputs', () => {
    expect(formatDateForTarget('15/09/2004', 'date')).toBe('2004-09-15');
    expect(formatDateForTarget('09/25/2004', 'date')).toBe('2004-09-25');
    expect(formatDateForTarget('2004-09-15', 'text', 'DD/MM/YYYY')).toBe('15/09/2004');
    expect(formatDateForTarget('2004-09-15', 'text', 'DD-MM-YYYY')).toBe('15-09-2004');
    expect(formatDateForTarget('2004-09-15', 'text', 'MM/DD/YYYY')).toBe('09/15/2004');
    expect(formatDateForTarget('15/09/2004', 'text', 'YYYY-MM-DD')).toBe('2004-09-15');
  });

  it('normalizes phone numbers for digit-only patterns and tight maxlength without truncation', () => {
    expect(formatPhoneForTarget('(555) 123-4567', 10, '')).toBe('5551234567');
    expect(formatPhoneForTarget('555-123-4567', null, '^[0-9]{10}$')).toBe('5551234567');
    expect(formatPhoneForTarget('555 123 4567', 10, '\\d{10}')).toBe('5551234567');
    // Does not unsafely truncate when digits exceed maxlength
    expect(formatPhoneForTarget('+1 (555) 123-4567', 10, '^[0-9]{10}$')).toBe('+1 (555) 123-4567');
    // Preserves formatting when no tight constraint applies
    expect(formatPhoneForTarget('+1 (555) 123-4567', null, '')).toBe('+1 (555) 123-4567');
  });

  it('normalizes email and postal code whitespace', () => {
    expect(normalizeEmail('  Ada.Lovelace@Example.COM  ')).toBe('ada.lovelace@example.com');
    expect(normalizePostalCode('  SW1A   1AA  ')).toBe('SW1A 1AA');
  });

  it('applies formatValueForElement inside fillEntireForm', async () => {
    const form = document.createElement('form');

    const dobLabel = document.createElement('label');
    dobLabel.htmlFor = 'dob';
    dobLabel.textContent = 'Date of Birth';
    const dobInput = document.createElement('input');
    dobInput.id = 'dob';
    dobInput.name = 'date_of_birth';
    dobInput.type = 'date';
    dobInput.style.position = 'fixed';

    const phoneLabel = document.createElement('label');
    phoneLabel.htmlFor = 'phone';
    phoneLabel.textContent = 'Phone Number';
    const phoneInput = document.createElement('input');
    phoneInput.id = 'phone';
    phoneInput.name = 'phone';
    phoneInput.type = 'tel';
    phoneInput.setAttribute('maxlength', '10');
    phoneInput.style.position = 'fixed';

    const emailLabel = document.createElement('label');
    emailLabel.htmlFor = 'email';
    emailLabel.textContent = 'Email';
    const emailInput = document.createElement('input');
    emailInput.id = 'email';
    emailInput.name = 'email';
    emailInput.type = 'email';
    emailInput.style.position = 'fixed';

    const wrap = (label: HTMLLabelElement, input: HTMLInputElement) => {
      const div = document.createElement('div');
      div.append(label, input);
      return div;
    };

    form.append(wrap(dobLabel, dobInput), wrap(phoneLabel, phoneInput), wrap(emailLabel, emailInput));
    document.body.appendChild(form);

    expect(formatValueForElement(dobInput, '15/09/2004', 'date_of_birth')).toBe('2004-09-15');

    vi.stubGlobal('chrome', {
      runtime: {
        lastError: null,
        sendMessage: vi.fn((msg: { type: string; payload?: { field?: string } }, cb: (res: unknown) => void) => {
          if (msg.type === 'GET_VALUES_FOR_FIELD') {
            const values: Record<string, string> = {
              date_of_birth: '15/09/2004',
              phone: '(555) 123-4567',
              email: '  ADA@Example.COM ',
            };
            const val = msg.payload?.field ? values[msg.payload.field] : undefined;
            cb({
              success: true,
              data: val
                ? [{ id: `v-${msg.payload?.field}`, field: msg.payload?.field, value: val, createdAt: 1, updatedAt: 1, usageCount: 0 }]
                : [],
            });
            return;
          }
          cb({ success: true });
        }),
      },
    });

    const count = await fillEntireForm([], 'example.com', 0.5);
    expect(count).toBe(3);
    expect(dobInput.value).toBe('2004-09-15');
    expect(phoneInput.value).toBe('5551234567');
    expect(emailInput.value).toBe('ada@example.com');
  });
});
