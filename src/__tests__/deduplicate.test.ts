import { describe, it, expect } from 'vitest';
import {
  normalizeValueForComparison,
  analyzeDuplicates,
} from '../shared/utils/deduplicate';
import { DEFAULT_PROFILE_ID } from '../shared/types';
import type { SavedValue } from '../shared/types';

function makeValue(overrides: Partial<SavedValue> & { id: string }): SavedValue {
  return {
    field: 'full_name',
    value: 'John Smith',
    createdAt: 1000,
    updatedAt: 1000,
    usageCount: 1,
    ...overrides,
  };
}

describe('normalizeValueForComparison', () => {
  it('trims leading/trailing whitespace, collapses internal whitespace, and lowercases', () => {
    expect(normalizeValueForComparison('  John   Smith ')).toBe('john smith');
    expect(normalizeValueForComparison('john smith')).toBe('john smith');
    expect(normalizeValueForComparison('JOHN\t\nSMITH')).toBe('john smith');
  });

  it('handles empty strings and non-string inputs safely', () => {
    expect(normalizeValueForComparison('')).toBe('');
    expect(normalizeValueForComparison('   ')).toBe('');
    expect(normalizeValueForComparison(null as unknown as string)).toBe('');
  });
});

describe('analyzeDuplicates', () => {
  it('groups entries with identical field, profileId, and normalized value regardless of label', () => {
    const input: SavedValue[] = [
      makeValue({ id: '1', value: '  John   Smith ', label: 'Home', usageCount: 2 }),
      makeValue({ id: '2', value: 'john smith', label: 'Work', usageCount: 5 }),
      makeValue({ id: '3', value: 'JOHN SMITH', usageCount: 1 }),
    ];

    const result = analyzeDuplicates(input);
    expect(result.totalDuplicateGroups).toBe(1);
    expect(result.totalRedundantEntries).toBe(2);
    expect(result.groups[0].recommendedPrimaryId).toBe('2');
    expect(result.groups[0].entries.map((e) => e.id)).toEqual(['2', '1', '3']);
  });

  it('never merges entries across different semantic fields or profiles', () => {
    const input: SavedValue[] = [
      makeValue({ id: '1', field: 'full_name', profileId: 'default', value: 'Alex' }),
      makeValue({ id: '2', field: 'first_name', profileId: 'default', value: 'Alex' }),
      makeValue({ id: '3', field: 'full_name', profileId: 'work', value: 'Alex' }),
    ];

    const result = analyzeDuplicates(input);
    expect(result.totalDuplicateGroups).toBe(0);
    expect(result.totalRedundantEntries).toBe(0);
  });

  it('treats missing profileId as DEFAULT_PROFILE_ID', () => {
    const input: SavedValue[] = [
      makeValue({ id: '1', profileId: undefined, value: 'test@example.com', field: 'email', usageCount: 1 }),
      makeValue({ id: '2', profileId: DEFAULT_PROFILE_ID, value: 'TEST@EXAMPLE.COM', field: 'email', usageCount: 3 }),
    ];

    const result = analyzeDuplicates(input);
    expect(result.totalDuplicateGroups).toBe(1);
    expect(result.groups[0].profileId).toBe(DEFAULT_PROFILE_ID);
    expect(result.groups[0].recommendedPrimaryId).toBe('2');
  });

  it('ignores single-entry groups and handles empty values', () => {
    const input: SavedValue[] = [
      makeValue({ id: '1', value: 'Unique' }),
      makeValue({ id: '2', value: '', field: 'city' }),
      makeValue({ id: '3', value: '   ', field: 'city' }),
    ];

    const result = analyzeDuplicates(input);
    expect(result.totalDuplicateGroups).toBe(1);
    expect(result.groups[0].field).toBe('city');
  });

  it('selects primary deterministically by usageCount, then lastUsedAt, then createdAt', () => {
    const input: SavedValue[] = [
      makeValue({ id: 'a', usageCount: 3, lastUsedAt: 500, createdAt: 100 }),
      makeValue({ id: 'b', usageCount: 3, lastUsedAt: 900, createdAt: 50 }),
      makeValue({ id: 'c', usageCount: 3, lastUsedAt: undefined, createdAt: 2000 }),
    ];

    const result = analyzeDuplicates(input);
    expect(result.groups[0].recommendedPrimaryId).toBe('b');

    const tieLastUsed: SavedValue[] = [
      makeValue({ id: 'x', usageCount: 2, lastUsedAt: undefined, createdAt: 100 }),
      makeValue({ id: 'y', usageCount: 2, lastUsedAt: undefined, createdAt: 300 }),
    ];
    expect(analyzeDuplicates(tieLastUsed).groups[0].recommendedPrimaryId).toBe('y');
  });

  it('does not mutate input arrays or objects and ignores duplicate/malformed IDs', () => {
    const v1 = makeValue({ id: '1', value: '  Hello  ' });
    const v2 = makeValue({ id: '2', value: 'hello' });
    const malformed = { id: '', field: 'full_name', value: 'hello' } as SavedValue;
    const input = [v1, v2, v1, malformed];
    const snapshot = JSON.stringify(input);

    const result = analyzeDuplicates(input);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(result.totalDuplicateGroups).toBe(1);
    expect(result.groups[0].entries).toHaveLength(2);
  });
});
