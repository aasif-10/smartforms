import { describe, it, expect } from 'vitest';
import { searchQuickFillValues } from '../shared/utils/quick-fill-search';
import type { SavedValue } from '../shared/types';

function makeValue(overrides: Partial<SavedValue> & { id: string }): SavedValue {
  return {
    field: 'full_name',
    value: 'Jane Doe',
    createdAt: 1000,
    updatedAt: 1000,
    usageCount: 1,
    ...overrides,
  };
}

describe('searchQuickFillValues', () => {
  const sampleValues: SavedValue[] = [
    makeValue({ id: '1', field: 'email', value: 'work@example.com', label: 'Work', usageCount: 2 }),
    makeValue({ id: '2', field: 'full_name', value: 'Jane Doe', label: 'Personal', usageCount: 5 }),
    makeValue({ id: '3', field: 'city', value: 'New York', label: 'Home', usageCount: 1 }),
  ];

  it('returns all values sorted by usageCount when query is empty', () => {
    const results = searchQuickFillValues(sampleValues, '   ');
    expect(results.map((r) => r.savedValue.id)).toEqual(['2', '1', '3']);
  });

  it('ranks exact label match above semantic field and value matches', () => {
    const results = searchQuickFillValues(sampleValues, '  work ');
    expect(results[0].savedValue.id).toBe('1');
  });

  it('matches semantic field labels case-insensitively', () => {
    const results = searchQuickFillValues(sampleValues, 'EMAIL');
    expect(results).toHaveLength(1);
    expect(results[0].savedValue.id).toBe('1');
  });

  it('supports partial substring and fuzzy matching', () => {
    expect(searchQuickFillValues(sampleValues, 'york').map((r) => r.savedValue.id)).toEqual(['3']);
    expect(searchQuickFillValues(sampleValues, 'jdoe').map((r) => r.savedValue.id)).toContain('2');
  });

  it('returns empty array when nothing matches', () => {
    expect(searchQuickFillValues(sampleValues, 'zzzzzz')).toEqual([]);
  });
});
