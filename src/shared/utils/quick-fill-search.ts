/**
 * SmartForm Saver — Quick-Fill Search Utility
 *
 * Pure, deterministic local search and ranking for saved values
 * used by the keyboard-first Quick-Fill Command Palette.
 */

import type { SavedValue } from '../types';
import { FIELD_TAXONOMY } from '../constants/taxonomy';

export interface QuickFillSearchItem {
  savedValue: SavedValue;
  fieldLabel: string;
  score: number;
}

function normalize(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

function isSubsequence(query: string, target: string): boolean {
  let qi = 0;
  for (let ti = 0; ti < target.length && qi < query.length; ti++) {
    if (target[ti] === query[qi]) {
      qi++;
    }
  }
  return qi === query.length;
}

/**
 * Compute deterministic match score (higher = better, 0 = no match).
 *
 * Ranking:
 * 1. Exact label match (1000)
 * 2. Exact semantic-field / taxonomy-label match (900)
 * 3. Exact value match (800)
 * 4. Prefix matches (600–650)
 * 5. Substring matches (400–450)
 * 6. Fuzzy subsequence matches (200)
 */
function scoreMatch(query: string, value: SavedValue, fieldLabel: string): number {
  const label = normalize(value.label ?? '');
  const fieldKey = normalize(value.field);
  const taxonomyLabel = normalize(fieldLabel);
  const content = normalize(value.value);

  if (label && label === query) return 1000;
  if (fieldKey === query || taxonomyLabel === query) return 900;
  if (content === query) return 800;

  if (label.startsWith(query)) return 650;
  if (fieldKey.startsWith(query) || taxonomyLabel.startsWith(query)) return 625;
  if (content.startsWith(query)) return 600;

  if (label.includes(query)) return 450;
  if (fieldKey.includes(query) || taxonomyLabel.includes(query)) return 425;
  if (content.includes(query)) return 400;

  if (
    (label && isSubsequence(query, label)) ||
    isSubsequence(query, taxonomyLabel) ||
    isSubsequence(query, content)
  ) {
    return 200;
  }

  return 0;
}

/**
 * Search and rank saved values for the Quick-Fill Command Palette.
 */
export function searchQuickFillValues(
  values: readonly SavedValue[],
  rawQuery: string,
): QuickFillSearchItem[] {
  const query = normalize(rawQuery);
  const results: QuickFillSearchItem[] = [];

  for (const savedValue of values) {
    const entry = FIELD_TAXONOMY.find((f) => f.key === savedValue.field);
    const fieldLabel = entry?.label ?? savedValue.field;

    if (!query) {
      results.push({ savedValue, fieldLabel, score: 1 });
      continue;
    }

    const score = scoreMatch(query, savedValue, fieldLabel);
    if (score > 0) {
      results.push({ savedValue, fieldLabel, score });
    }
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const usageDiff = (b.savedValue.usageCount ?? 0) - (a.savedValue.usageCount ?? 0);
    if (usageDiff !== 0) return usageDiff;
    const lastUsedDiff = (b.savedValue.lastUsedAt ?? 0) - (a.savedValue.lastUsedAt ?? 0);
    if (lastUsedDiff !== 0) return lastUsedDiff;
    return a.savedValue.id.localeCompare(b.savedValue.id);
  });

  return results;
}
