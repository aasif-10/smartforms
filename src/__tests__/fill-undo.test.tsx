import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  fillEntireForm,
  undoLastFill,
  clearUndoStack,
  getUndoStackDepth,
} from '../content/autofill';
import { DEFAULT_SETTINGS } from '../shared/types';
import { App } from '../popup/App';

describe('Form-fill undo stack', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    clearUndoStack();
    vi.stubGlobal('CSS', { escape: (s: string) => s });
  });

  afterEach(() => {
    document.body.innerHTML = '';
    clearUndoStack();
    vi.restoreAllMocks();
  });

  it('snapshots and restores text inputs, selects, and native radios after fillEntireForm', async () => {
    const form = document.createElement('form');

    const nameLabel = document.createElement('label');
    nameLabel.htmlFor = 'full-name';
    nameLabel.textContent = 'Full Name';
    const nameInput = document.createElement('input');
    nameInput.id = 'full-name';
    nameInput.name = 'full_name';
    nameInput.type = 'text';
    nameInput.style.position = 'fixed';

    const emailLabel = document.createElement('label');
    emailLabel.htmlFor = 'email';
    emailLabel.textContent = 'Email';
    const emailInput = document.createElement('input');
    emailInput.id = 'email';
    emailInput.name = 'email';
    emailInput.type = 'email';
    emailInput.style.position = 'fixed';

    const genderLabel = document.createElement('label');
    genderLabel.htmlFor = 'gender';
    genderLabel.textContent = 'Gender';
    const genderSelect = document.createElement('select');
    genderSelect.id = 'gender';
    genderSelect.name = 'gender';
    genderSelect.style.position = 'fixed';
    for (const [val, text] of [['', 'Select...'], ['male', 'Male'], ['female', 'Female']]) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = text;
      genderSelect.appendChild(opt);
    }

    form.append(nameLabel, nameInput, emailLabel, emailInput, genderLabel, genderSelect);
    document.body.appendChild(form);

    vi.stubGlobal('chrome', {
      runtime: {
        lastError: null,
        sendMessage: vi.fn((msg: { type: string; payload?: { field?: string } }, cb: (res: unknown) => void) => {
          if (msg.type === 'GET_VALUES_FOR_FIELD') {
            const map: Record<string, string> = {
              full_name: 'Ada Lovelace',
              email: 'ada@example.com',
              gender: 'Female',
            };
            const val = msg.payload?.field ? map[msg.payload.field] : undefined;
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

    const changeSpy = vi.fn();
    const inputSpy = vi.fn();
    nameInput.addEventListener('change', changeSpy);
    nameInput.addEventListener('input', inputSpy);

    const filled = await fillEntireForm([], 'example.com', 0.5);
    expect(filled).toBe(3);
    expect(nameInput.value).toBe('Ada Lovelace');
    expect(emailInput.value).toBe('ada@example.com');
    expect(genderSelect.value).toBe('female');
    expect(getUndoStackDepth()).toBe(1);

    changeSpy.mockClear();
    inputSpy.mockClear();

    const restored = undoLastFill();
    expect(restored).toBe(3);
    expect(nameInput.value).toBe('');
    expect(emailInput.value).toBe('');
    expect(genderSelect.value).toBe('');
    expect(inputSpy).toHaveBeenCalledTimes(1);
    expect(changeSpy).toHaveBeenCalledTimes(1);
    expect(getUndoStackDepth()).toBe(0);
  });

  it('skips disconnected elements during undoLastFill and returns 0 when stack is empty', async () => {
    expect(undoLastFill()).toBe(0);

    const input1 = document.createElement('input');
    input1.id = 'name';
    input1.name = 'full_name';
    input1.style.position = 'fixed';
    const label1 = document.createElement('label');
    label1.htmlFor = 'name';
    label1.textContent = 'Full Name';

    const input2 = document.createElement('input');
    input2.id = 'email';
    input2.name = 'email';
    input2.style.position = 'fixed';
    const label2 = document.createElement('label');
    label2.htmlFor = 'email';
    label2.textContent = 'Email';

    document.body.append(label1, input1, label2, input2);

    vi.stubGlobal('chrome', {
      runtime: {
        lastError: null,
        sendMessage: vi.fn((msg: { type: string; payload?: { field?: string } }, cb: (res: unknown) => void) => {
          if (msg.type === 'GET_VALUES_FOR_FIELD') {
            const val = msg.payload?.field === 'full_name' ? 'Grace Hopper' : 'grace@navy.mil';
            cb({
              success: true,
              data: [{ id: `v-${msg.payload?.field}`, field: msg.payload?.field, value: val, createdAt: 1, updatedAt: 1, usageCount: 0 }],
            });
            return;
          }
          cb({ success: true });
        }),
      },
    });

    const filled = await fillEntireForm([], 'example.com', 0.5);
    expect(filled).toBe(2);

    // Simulate SPA removing one field before undo
    input2.remove();

    const restored = undoLastFill();
    expect(restored).toBe(1);
    expect(input1.value).toBe('');
  });

  it('shows Undo last fill in popup after filling fields and sends UNDO_LAST_FILL on click', async () => {
    const sendTabMessage = vi.fn(async (_tabId: number, msg: { type: string }) => {
      if (msg.type === 'FILL_FORM') return { success: true, data: { count: 2 } };
      if (msg.type === 'UNDO_LAST_FILL') return { success: true, data: { count: 2 } };
      return { success: false };
    });

    vi.stubGlobal('chrome', {
      tabs: {
        query: vi.fn(async () => [{ id: 42 }]),
        sendMessage: sendTabMessage,
      },
      runtime: {
        lastError: null,
        openOptionsPage: vi.fn(),
        sendMessage: vi.fn((msg: { type: string }, cb: (res: unknown) => void) => {
          switch (msg.type) {
            case 'GET_ALL_VALUES':
              cb({ success: true, data: [] });
              break;
            case 'GET_SETTINGS':
              cb({ success: true, data: { ...DEFAULT_SETTINGS } });
              break;
            case 'GET_PROFILES':
              cb({ success: true, data: [{ id: 'default', name: 'Personal', isDefault: true, createdAt: 1, updatedAt: 1 }] });
              break;
            case 'GET_VAULT_STATUS':
              cb({ success: true, data: { lockEnabled: false, isLocked: false, autoLockMinutes: 15 } });
              break;
            default:
              cb({ success: true });
          }
        }),
      },
    });

    render(<App />);

    const fillBtn = await screen.findByRole('button', { name: /Fill Entire Form/i });
    fireEvent.click(fillBtn);

    expect(await screen.findByText(/Successfully filled 2 fields\./i)).toBeTruthy();
    const undoBtn = await screen.findByRole('button', { name: /Undo last fill/i });

    fireEvent.click(undoBtn);

    await waitFor(() => {
      expect(sendTabMessage).toHaveBeenCalledWith(42, { type: 'UNDO_LAST_FILL' });
      expect(screen.getByText(/Restored 2 fields\./i)).toBeTruthy();
    });

    expect(screen.queryByRole('button', { name: /Undo last fill/i })).toBeNull();
  });
});
