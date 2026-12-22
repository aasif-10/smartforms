import { describe, it, expect, vi, beforeEach } from 'vitest';
import { chromeStorage, KEYS } from '../shared/storage/chrome-storage';
import type { SavedValue } from '../shared/types';

function makeValue(id: string, value: string, field: SavedValue['field'] = 'email'): SavedValue {
  return {
    id,
    field,
    value,
    createdAt: 1000,
    updatedAt: 1000,
    usageCount: 1,
  };
}

describe('chromeStorage.deduplicateValues', () => {
  let store: Record<string, unknown>;

  beforeEach(() => {
    store = {};
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: store[key] })),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(store, items);
          }),
          remove: vi.fn(async (key: string) => {
            delete store[key];
          }),
        },
        session: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => undefined),
          remove: vi.fn(async () => undefined),
        },
      },
    });
  });

  it('removes redundant entries and preserves selected primary entries', async () => {
    store[KEYS.VALUES] = [
      makeValue('1', 'a@b.com'),
      makeValue('2', 'A@B.COM'),
      makeValue('3', 'unique@b.com'),
    ];

    const result = await chromeStorage.deduplicateValues([
      { primaryId: '2', removeIds: ['1'] },
    ]);

    expect(result).toEqual({ success: true, removedCount: 1, preservedCount: 1 });
    const remaining = await chromeStorage.getAllValues();
    expect(remaining.map((v) => v.id)).toEqual(['2', '3']);
  });

  it('rejects invalid IDs or attempts to delete a primary entry', async () => {
    store[KEYS.VALUES] = [makeValue('1', 'a@b.com'), makeValue('2', 'a@b.com')];

    const invalidResult = await chromeStorage.deduplicateValues([
      { primaryId: 'missing', removeIds: ['1'] },
    ]);
    expect(invalidResult.success).toBe(false);

    const selfDeleteResult = await chromeStorage.deduplicateValues([
      { primaryId: '1', removeIds: ['1'] },
    ]);
    expect(selfDeleteResult.success).toBe(false);
  });

  it('handles storage write failure and attempts rollback', async () => {
    const initial = [makeValue('1', 'a@b.com'), makeValue('2', 'a@b.com')];
    store[KEYS.VALUES] = initial;

    (chrome.storage.local.set as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error('Quota exceeded'),
    );

    const result = await chromeStorage.deduplicateValues([
      { primaryId: '1', removeIds: ['2'] },
    ]);

    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
    expect(store[KEYS.VALUES]).toEqual(initial);
  });

  it('returns an error when vault is locked', async () => {
    store[KEYS.VAULT_META] = { enabled: true, salt: 'abc', iterations: 100000 };
    store[KEYS.VALUES] = { encrypted: true };

    const result = await chromeStorage.deduplicateValues([
      { primaryId: '1', removeIds: ['2'] },
    ]);

    expect(result.success).toBe(false);
    expect(result.error?.toLowerCase()).toContain('locked');
  });
});
