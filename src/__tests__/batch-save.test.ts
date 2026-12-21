import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  attachFormSubmitCapture,
  collectUnsavedFormItems,
  detachFormSubmitCapture,
} from '../content/save-prompt';
import { hideBatchSaveDialog } from '../content/ui/batch-save-dialog';
import { destroyShadowContainer } from '../content/ui/shadow-container';

function makeForm(): HTMLFormElement {
  const form = document.createElement('form');

  const nameLabel = document.createElement('label');
  nameLabel.htmlFor = 'full-name';
  nameLabel.textContent = 'Full Name';
  const nameInput = document.createElement('input');
  nameInput.id = 'full-name';
  nameInput.name = 'full_name';
  nameInput.value = 'Ada Lovelace';
  nameInput.style.position = 'fixed';

  const emailLabel = document.createElement('label');
  emailLabel.htmlFor = 'email';
  emailLabel.textContent = 'Email';
  const emailInput = document.createElement('input');
  emailInput.id = 'email';
  emailInput.name = 'email';
  emailInput.type = 'email';
  emailInput.value = 'ada@example.com';
  emailInput.style.position = 'fixed';

  const pwdLabel = document.createElement('label');
  pwdLabel.htmlFor = 'password';
  pwdLabel.textContent = 'Password';
  const pwdInput = document.createElement('input');
  pwdInput.id = 'password';
  pwdInput.name = 'password';
  pwdInput.type = 'password';
  pwdInput.value = 'super-secret';
  pwdInput.style.position = 'fixed';

  const wrap = (label: HTMLLabelElement, input: HTMLInputElement) => {
    const group = document.createElement('div');
    group.append(label, input);
    return group;
  };

  form.append(wrap(nameLabel, nameInput), wrap(emailLabel, emailInput), wrap(pwdLabel, pwdInput));
  document.body.appendChild(form);
  return form;
}

describe('Form-submission batch save queue', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.stubGlobal('CSS', { escape: (s: string) => s });
  });

  afterEach(() => {
    detachFormSubmitCapture();
    hideBatchSaveDialog();
    destroyShadowContainer();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('collects only unsaved non-sensitive form fields and skips passwords and duplicates', async () => {
    const form = makeForm();

    vi.stubGlobal('chrome', {
      runtime: {
        lastError: null,
        sendMessage: vi.fn((msg: { type: string; payload?: { field?: string } }, cb: (res: unknown) => void) => {
          if (msg.type === 'GET_VALUES_FOR_FIELD') {
            // Simulate email already saved
            const data =
              msg.payload?.field === 'email'
                ? [{ id: 'existing', field: 'email', value: 'ada@example.com', createdAt: 1, updatedAt: 1, usageCount: 1 }]
                : [];
            cb({ success: true, data });
            return;
          }
          cb({ success: true });
        }),
      },
    });

    const items = await collectUnsavedFormItems(form, [], 'example.com', 'default');
    expect(items).toHaveLength(1);
    expect(items[0].field).toBe('full_name');
    expect(items[0].value).toBe('Ada Lovelace');
  });

  it('renders batch review bar inside shadow DOM and saves only checked items with reclassified types', async () => {
    const form = makeForm();
    const savedPayloads: Array<{ field: string; value: string }> = [];

    vi.stubGlobal('chrome', {
      runtime: {
        lastError: null,
        sendMessage: vi.fn(
          (msg: { type: string; payload?: { value?: { field: string; value: string } } }, cb: (res: unknown) => void) => {
            if (msg.type === 'GET_VALUES_FOR_FIELD') {
              cb({ success: true, data: [] });
              return;
            }
            if (msg.type === 'SAVE_VALUE' && msg.payload?.value) {
              savedPayloads.push({
                field: msg.payload.value.field,
                value: msg.payload.value.value,
              });
              cb({ success: true });
              return;
            }
            cb({ success: true });
          },
        ),
      },
    });

    attachFormSubmitCapture([], 'example.com', 'default');
    form.addEventListener('submit', (e) => e.preventDefault());
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    // Wait for async collection and shadow DOM render
    await vi.waitFor(() => {
      const host = document.getElementById('smartform-saver-shadow-host');
      const dialog = host?.shadowRoot?.querySelector('.sf-batch-save-dialog');
      expect(dialog).toBeTruthy();
    });

    const host = document.getElementById('smartform-saver-shadow-host')!;
    const dialog = host.shadowRoot!.querySelector('.sf-batch-save-dialog')!;
    const checkboxes = dialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    const selects = dialog.querySelectorAll<HTMLSelectElement>('select');
    expect(checkboxes).toHaveLength(2);

    // Uncheck email, reclassify full_name -> first_name
    checkboxes[1].checked = false;
    selects[0].value = 'first_name';

    const saveBtn = dialog.querySelector<HTMLButtonElement>('[data-action="save-selected"]')!;
    saveBtn.click();

    await vi.waitFor(() => {
      expect(savedPayloads).toEqual([{ field: 'first_name', value: 'Ada Lovelace' }]);
    });

    expect(host.shadowRoot?.querySelector('.sf-batch-save-dialog')).toBeNull();
  });

  it('dismisses the batch review bar without saving when Dismiss is clicked', async () => {
    const form = makeForm();
    const saveSpy = vi.fn();

    vi.stubGlobal('chrome', {
      runtime: {
        lastError: null,
        sendMessage: vi.fn((msg: { type: string }, cb: (res: unknown) => void) => {
          if (msg.type === 'GET_VALUES_FOR_FIELD') {
            cb({ success: true, data: [] });
            return;
          }
          if (msg.type === 'SAVE_VALUE') {
            saveSpy();
          }
          cb({ success: true });
        }),
      },
    });

    attachFormSubmitCapture([], 'example.com', 'default');
    form.addEventListener('submit', (e) => e.preventDefault());
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await vi.waitFor(() => {
      const host = document.getElementById('smartform-saver-shadow-host');
      expect(host?.shadowRoot?.querySelector('.sf-batch-save-dialog')).toBeTruthy();
    });

    const host = document.getElementById('smartform-saver-shadow-host')!;
    const dismissBtn = host.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="dismiss"]')!;
    dismissBtn.click();

    expect(host.shadowRoot?.querySelector('.sf-batch-save-dialog')).toBeNull();
    expect(saveSpy).not.toHaveBeenCalled();
  });
});
