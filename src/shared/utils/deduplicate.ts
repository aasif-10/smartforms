/**
 * SmartForm Saver — Saved-Value Deduplication Analyzer
 *
 * Pure utility functions for normalizing saved values, detecting duplicate
 * groups isolated by semantic field and profile, and recommending a primary
 * entry to keep.
 */

import { DEFAULT_PROFILE_ID } from '../types';
import type { SavedValue, SemanticField } from '../types';

export interface DuplicateGroup {
  /** Deterministic key: `${field}::${profileId}::${normalizedValue}` */
  key: string;
  field: SemanticField;
  profileId: string;
  normalizedValue: string;
  /** Original SavedValue entries in deterministic order (recommended first). */
  entries: SavedValue[];
  /** ID of the recommended primary entry to keep. */
  recommendedPrimaryId: string;
}

export interface DeduplicationAnalysis {
  groups: DuplicateGroup[];
  totalDuplicateGroups: number;
  totalRedundantEntries: number;
}

/**
 * Normalize a saved value for duplicate comparison:
 * - Trim leading and trailing whitespace
 * - Collapse consecutive internal whitespace into a single space
 * - Lowercase for case-insensitive comparison
 *
 * Original stored values are never mutated.
 */
export function normalizeValueForComparison(value: string): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Compare two SavedValue entries to determine which should be recommended
 * as the primary entry to keep.
 *
 * Priority:
 * 1. Highest `usageCount`
 * 2. Most recent `lastUsedAt` (missing treated as 0)
 * 3. `createdAt` (most recent first)
 * 4. `id` (lexicographical tie-breaker for full determinism)
 */
export function comparePrimaryPriority(a: SavedValue, b: SavedValue): number {
  const usageDiff = (b.usageCount ?? 0) - (a.usageCount ?? 0);
  if (usageDiff !== 0) return usageDiff;

  const lastUsedDiff = (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0);
  if (lastUsedDiff !== 0) return lastUsedDiff;

  const createdDiff = (b.createdAt ?? 0) - (a.createdAt ?? 0);
  if (createdDiff !== 0) return createdDiff;

  return a.id.localeCompare(b.id);
}

/**
 * Analyze an array of SavedValue entries and return deterministic duplicate groups.
 *
 * - Groups only entries sharing the exact same `field`, `profileId`, and normalized `value`.
 * - Ignores groups with fewer than 2 entries.
 * - Deduplicates malformed/duplicate IDs safely without mutating inputs.
 */
export function analyzeDuplicates(values: readonly SavedValue[]): DeduplicationAnalysis {
  if (!Array.isArray(values) || values.length === 0) {
    return {
      groups: [],
      totalDuplicateGroups: 0,
      totalRedundantEntries: 0,
    };
  }

  const seenIds = new Set<string>();
  const buckets = new Map<string, { field: SemanticField; profileId: string; normalizedValue: string; entries: SavedValue[] }>();

  for (const entry of values) {
    if (!entry || typeof entry.id !== 'string' || !entry.id || typeof entry.field !== 'string') {
      continue;
    }
    if (seenIds.has(entry.id)) {
      continue;
    }
    seenIds.add(entry.id);

    const profileId = entry.profileId || DEFAULT_PROFILE_ID;
    const normalizedValue = normalizeValueForComparison(entry.value);
    const key = `${entry.field}::${profileId}::${normalizedValue}`;

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        field: entry.field,
        profileId,
        normalizedValue,
        entries: [],
      };
      buckets.set(key, bucket);
    }
    bucket.entries.push(entry);
  }

  const groups: DuplicateGroup[] = [];
  let totalRedundantEntries = 0;

  for (const [key, bucket] of buckets.entries()) {
    if (bucket.entries.length < 2) {
      continue;
    }

    const sortedEntries = [...bucket.entries].sort(comparePrimaryPriority);
    const recommendedPrimaryId = sortedEntries[0].id;

    groups.push({
      key,
      field: bucket.field,
      profileId: bucket.profileId,
      normalizedValue: bucket.normalizedValue,
      entries: sortedEntries,
      recommendedPrimaryId,
    });

    totalRedundantEntries += sortedEntries.length - 1;
  }

  groups.sort((a, b) => a.key.localeCompare(b.key));

  return {
    groups,
    totalDuplicateGroups: groups.length,
    totalRedundantEntries,
  };
}
