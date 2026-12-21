import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { CustomFieldDefinition, FieldMetadata } from '../shared/types';
import { classifyField } from '../shared/classifier/field-classifier';
import { chromeStorage } from '../shared/storage/chrome-storage';
import { CustomFieldsManager } from '../options/CustomFieldsManager';

function makeMeta(label: string): FieldMetadata {
  return {
    label,
    placeholder: '',
    name: '',
    id: '',
    ariaLabel: '',
    autocomplete: '',
    title: '',
    type: 'text',
    nearbyText: '',
    combinedText: label,
  };
}

function mockChromeStorage(): Record<string, unknown> {
  const store: Record<string, unknown> = {};
  vi.stubGlobal('chrome', {
    runtime: {
      lastError: null,
      getURL: (p: string) => p,
      getManifest: () => ({ version: '1.0.0' }),
      onMessage: { addListener: vi.fn() },
      onInstalled: { addListener: vi.fn() },
    },
    storage: {
      local: {
        get: vi.fn(async (key: string | string[]) => {
          if (typeof key === 'string') {
            return { [key]: store[key] };
          }
          const result: Record<string, unknown> = {};
          for (const k of key) result[k] = store[k];
          return result;
        }),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(store, items);
        }),
        remove: vi.fn(async (key: string) => {
          delete store[key];
        }),
      },
      session: {
        get: vi.fn(async () => ({})),
        set: vi.fn(async () => {}),
        remove: vi.fn(async () => {}),
      },
    },
  });
  return store;
}

describe('Custom taxonomy fields', () => {
  beforeEach(() => {
    mockChromeStorage();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('classifies form fields against custom taxonomy definitions by label and alias', () => {
    const customFields: CustomFieldDefinition[] = [
      {
        key: 'custom_github_profile',
        label: 'GitHub Profile',
        aliases: ['github url', 'github handle'],
        category: 'professional',
        createdAt: 1,
      },
    ];

    const byLabel = classifyField(makeMeta('GitHub Profile'), [], 'example.com', [], customFields);
    expect(byLabel[0]?.field).toBe('custom_github_profile');
    expect(byLabel[0]?.source).toBe('exact');

    const byAlias = classifyField(makeMeta('github handle'), [], 'example.com', [], customFields);
    expect(byAlias[0]?.field).toBe('custom_github_profile');
    expect(byAlias[0]?.source).toBe('alias');
  });

  it('persists, normalizes, and deletes custom fields while rejecting sensitive names', async () => {
    const saved = await chromeStorage.saveCustomField({
      key: 'github_profile',
      label: 'GitHub Profile',
      aliases: [' GitHub URL ', 'github url', ''],
      category: 'professional',
      createdAt: 1,
    });

    expect(saved.key).toBe('custom_github_profile');
    expect(saved.aliases).toEqual(['github url']);

    const list = await chromeStorage.getCustomFields();
    expect(list).toHaveLength(1);

    await expect(
      chromeStorage.saveCustomField({
        key: 'custom_secret_pw',
        label: 'Backup Password',
        aliases: [],
        category: 'other',
        createdAt: 2,
      }),
    ).rejects.toThrow(/sensitive/i);

    await expect(
      chromeStorage.saveCustomField({
        key: 'custom_token',
        label: 'My Field',
        aliases: ['otp code'],
        category: 'other',
        createdAt: 3,
      }),
    ).rejects.toThrow(/sensitive/i);

    await chromeStorage.deleteCustomField('custom_github_profile');
    expect(await chromeStorage.getCustomFields()).toHaveLength(0);
  });

  it('handles GET/SAVE/DELETE_CUSTOM_FIELD messages in the service worker', async () => {
    const { handleMessage } = await import('../background/service-worker');
    const saveRes = await handleMessage({
      type: 'SAVE_CUSTOM_FIELD',
      payload: {
        field: {
          key: 'custom_portfolio',
          label: 'Portfolio URL',
          aliases: ['personal website'],
          category: 'professional',
          createdAt: 1,
        },
      },
    });
    expect(saveRes.success).toBe(true);

    const getRes = await handleMessage({ type: 'GET_CUSTOM_FIELDS' });
    expect(getRes.success).toBe(true);
    expect((getRes.data as CustomFieldDefinition[]).length).toBe(1);

    const delRes = await handleMessage({
      type: 'DELETE_CUSTOM_FIELD',
      payload: { key: 'custom_portfolio' },
    });
    expect(delRes.success).toBe(true);

    const getAfter = await handleMessage({ type: 'GET_CUSTOM_FIELDS' });
    expect((getAfter.data as CustomFieldDefinition[]).length).toBe(0);
  });

  it('renders CustomFieldsManager UI and supports add/delete flows', async () => {
    const items: CustomFieldDefinition[] = [];
    vi.stubGlobal('chrome', {
      runtime: {
        lastError: null,
        sendMessage: vi.fn((msg: { type: string; payload?: { field?: CustomFieldDefinition; key?: string } }, cb: (res: unknown) => void) => {
          if (msg.type === 'GET_CUSTOM_FIELDS') {
            cb({ success: true, data: [...items] });
            return;
          }
          if (msg.type === 'SAVE_CUSTOM_FIELD' && msg.payload?.field) {
            items.push(msg.payload.field);
            cb({ success: true, data: msg.payload.field });
            return;
          }
          if (msg.type === 'DELETE_CUSTOM_FIELD' && msg.payload?.key) {
            const idx = items.findIndex((i) => i.key === msg.payload?.key);
            if (idx >= 0) items.splice(idx, 1);
            cb({ success: true });
            return;
          }
          cb({ success: false, error: 'Unhandled' });
        }),
      },
    });

    render(<CustomFieldsManager />);
    expect(await screen.findByText(/No custom fields defined yet/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Field label/i), { target: { value: 'LinkedIn URL' } });
    fireEvent.change(screen.getByLabelText(/Aliases/i), { target: { value: 'linkedin, linkedin profile' } });
    fireEvent.click(screen.getByRole('button', { name: /Add custom field/i }));

    expect(await screen.findByText('LinkedIn URL')).toBeTruthy();
    expect(screen.getByText(/linkedin, linkedin profile/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Delete LinkedIn URL/i }));
    await waitFor(() => {
      expect(screen.getByText(/No custom fields defined yet/i)).toBeTruthy();
    });
  });
});
