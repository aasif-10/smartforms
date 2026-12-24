import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fillEntireForm, processFieldForAutofill, cleanupField } from '../content/autofill';
import { isControlEligibleForAutofill } from '../content/control-utils';
import { isSensitiveElement, isSensitiveText } from '../shared/constants/sensitive';
import type { SavedValue } from '../shared/types';

function makeSaved(field: SavedValue['field'], value: string): SavedValue {
  return {
    id: `sv-${field}`,
    field,
    value,
    createdAt: 1000,
    updatedAt: 1000,
    usageCount: 0,
  };
}

describe('Autofill control eligibility & sensitive hardening (#89)', () => {
  beforeEach(() => {
    const byField: Record<string, SavedValue[]> = {
      full_name: [makeSaved('full_name', 'Jane Doe')],
      first_name: [makeSaved('first_name', 'Jane')],
      email: [makeSaved('email', 'jane@example.com')],
      phone: [makeSaved('phone', '9876543210')],
      college: [makeSaved('college', 'MIT')],
    };

    vi.stubGlobal('CSS', {
      escape: (value: string) => value,
    });

    vi.stubGlobal('chrome', {
      runtime: {
        lastError: null,
        sendMessage: vi.fn((message, reply) => {
          if (message.type === 'GET_VALUES_FOR_FIELD') {
            reply({ success: true, data: byField[message.payload.field] ?? [] });
            return;
          }
          reply({ success: true });
        }),
      },
    });
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it('skips disabled, readOnly, fieldset-disabled, aria-disabled, aria-readonly, hidden, and display:none controls in fillEntireForm', async () => {
    document.body.innerHTML = `
      <form>
        <label for="disabled-email">Email</label>
        <input id="disabled-email" type="email" disabled style="position: fixed" />

        <label for="readonly-name">First Name</label>
        <input id="readonly-name" type="text" readonly style="position: fixed" />

        <fieldset disabled>
          <legend>
            <label for="legend-college">College</label>
            <input id="legend-college" type="text" style="position: fixed" />
          </legend>
          <label for="fieldset-phone">Phone</label>
          <input id="fieldset-phone" type="tel" style="position: fixed" />
        </fieldset>

        <div style="display: none">
          <label for="hidden-style-email">Email</label>
          <input id="hidden-style-email" type="email" style="position: fixed" />
        </div>

        <div aria-hidden="true">
          <label for="aria-hidden-phone">Phone</label>
          <input id="aria-hidden-phone" type="tel" style="position: fixed" />
        </div>

        <label for="aria-ro-tb">Full Name</label>
        <div id="aria-ro-tb" role="textbox" contenteditable="true" aria-readonly="true" style="position: fixed"></div>

        <label for="ce-false">Full Name</label>
        <div id="ce-false" role="textbox" contenteditable="false" style="position: fixed"></div>

        <label for="eligible-email">Email</label>
        <input id="eligible-email" type="email" style="position: fixed" />
      </form>
    `;

    const filled = await fillEntireForm([], 'example.test', 0.85);
    expect(filled).toBe(2);

    expect((document.getElementById('disabled-email') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('readonly-name') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('fieldset-phone') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('hidden-style-email') as HTMLInputElement).value).toBe('');
    expect((document.getElementById('aria-hidden-phone') as HTMLInputElement).value).toBe('');
    expect(document.getElementById('aria-ro-tb')!.textContent).toBe('');
    expect(document.getElementById('ce-false')!.textContent).toBe('');

    expect((document.getElementById('legend-college') as HTMLInputElement).value).toBe('MIT');
    expect((document.getElementById('eligible-email') as HTMLInputElement).value).toBe('jane@example.com');
  });

  it('skips non-editable controls in processFieldForAutofill without attaching handlers', async () => {
    const input = document.createElement('input');
    input.type = 'email';
    input.readOnly = true;
    input.setAttribute('aria-label', 'Email');
    document.body.appendChild(input);

    const classifications = await processFieldForAutofill(input, [], 'example.test');
    expect(classifications).toEqual([]);
    cleanupField(input);
  });

  it('reports false when all radio buttons in a group are disabled', () => {
    document.body.innerHTML = `
      <form>
        <input id="r1" type="radio" name="g" value="A" disabled />
        <input id="r2" type="radio" name="g" value="B" disabled />
      </form>
    `;
    const r1 = document.getElementById('r1') as HTMLInputElement;
    expect(isControlEligibleForAutofill(r1)).toBe(false);
  });

  it('detects webauthn autocomplete and banking/ID sensitive patterns', () => {
    const webauthn = document.createElement('input');
    webauthn.type = 'text';
    webauthn.setAttribute('autocomplete', 'username webauthn');
    expect(isSensitiveElement(webauthn)).toBe(true);

    for (const label of ['IBAN', 'Bank IFSC Code', 'SWIFT Code', 'BIC', 'Passport Number', 'CVV2']) {
      expect(isSensitiveText(label)).toBe(true);
    }
  });
});
