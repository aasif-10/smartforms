/**
 * SmartForm Saver — Autofill Engine
 *
 * Manages the display of autofill suggestions for detected fields.
 * Follows strict rules about when to show/hide suggestions:
 *
 * - Empty field → show saved suggestion
 * - Field has saved value → do nothing
 * - Field has different value → show "saved value available"
 * - Sensitive field → never show
 * - Low confidence → show but don't auto-fill
 */

import type {
  FieldClassification,
  SavedValue,
  FieldOverride,
  ExtensionMessage,
  ExtensionResponse,
  FillPreviewField,
  FillPreviewResult,
  ApplyFillSelection,
  ApplyFillResult,
  SemanticField,
} from '../shared/types';
import { detectFields, extractFieldMetadata, getSiblingFieldLabels } from './field-detector';
import { classifyField } from '../shared/classifier/field-classifier';
import { splitFullName } from '../shared/classifier/name-resolver';
import { FIELD_TAXONOMY } from '../shared/constants/taxonomy';
import { isSensitiveElement, isSensitiveText } from '../shared/constants/sensitive';
import {
  applyControlValue,
  findMatchingSelectOption,
  getControlValue,
  getRadioGroupMembers,
  isAriaDropdown,
  isAriaRadioGroup,
  isRadioInput,
  matchesControlValue,
} from './control-utils';
import {
  showSuggestion,
  hideSuggestion,
  hasOpenSuggestionDropdown,
  openSuggestionDropdown,
} from './ui/suggestion-chip';
import { formatValueForElement } from '../shared/utils/value-formatter';
import { logger } from '../shared/utils/logger';

/** Track fields with active autofill behavior. */
const autofillFields = new WeakMap<HTMLElement, {
  classifications: FieldClassification[];
  cleanup: () => void;
}>();

/**
 * Process a field for autofill: classify, fetch saved values, show suggestions.
 */
export async function processFieldForAutofill(
  element: HTMLElement,
  customMappings: FieldOverride[],
  hostname: string,
  signal?: AbortSignal,
  activeProfileId?: string,
): Promise<FieldClassification[]> {
  // Skip sensitive
  if (signal?.aborted || isSensitiveElement(element)) {
    logger.debug('Skipping sensitive field for autofill');
    return [];
  }

  // Extract metadata and classify
  const metadata = extractFieldMetadata(element);
  if (isSensitiveText(metadata.combinedText)) {
    logger.debug('Skipping sensitive field metadata for autofill');
    return [];
  }
  const siblingLabels = getSiblingFieldLabels(element);
  const classifications = classifyField(metadata, customMappings, hostname, siblingLabels);

  if (classifications.length === 0) {
    logger.debug('No classification for field, skipping autofill');
    return [];
  }

  const bestMatch = classifications[0];
  const fieldEntry = FIELD_TAXONOMY.find((e) => e.key === bestMatch.field);
  const fieldLabel = fieldEntry?.label ?? bestMatch.field;

  // Fetch saved values from background
  let savedValues: SavedValue[] = [];
  try {
    const response = await sendMessage<SavedValue[]>({
      type: 'GET_VALUES_FOR_FIELD',
      payload: {
        field: bestMatch.field,
        ...(activeProfileId ? { profileId: activeProfileId, includeFallback: true } : {}),
      },
    });
    if (response.success && response.data) {
      savedValues = response.data;
    }
  } catch (err) {
    logger.error('Failed to fetch saved values', err);
  }

  if (signal?.aborted || !element.isConnected) return [];

  // Check for inferred values (e.g., full_name → first_name/last_name)
  let inferredValues: SavedValue[] = [];
  let isInferred = false;

  if (savedValues.length === 0) {
    const inferred = await getInferredValues(bestMatch.field, activeProfileId, true);
    if (inferred.length > 0) {
      inferredValues = inferred;
      isInferred = true;
    }
  }

  if (signal?.aborted || !element.isConnected) return [];

  const valuesToShow = savedValues.length > 0 ? savedValues : inferredValues;

  // Set up focus/blur handlers across single controls and radio/ARIA groups
  const radioMembers = isRadioInput(element) ? getRadioGroupMembers(element) : [];
  const targets: HTMLElement[] = radioMembers.length > 0 ? radioMembers : [element];
  const usesGroupFocus = isAriaRadioGroup(element) || isAriaDropdown(element);

  let blurTimer: ReturnType<typeof setTimeout> | undefined;
  const onFocus = () => {
    clearTimeout(blurTimer);
    const currentValue = getControlValue(element);

    if (valuesToShow.length === 0) return;

    // Empty field → show suggestion
    if (!currentValue || currentValue.trim() === '') {
      showSuggestion(
        element,
        valuesToShow,
        fieldLabel,
        isInferred,
        (selected) => { void handleAcceptSuggestion(element, selected); },
        () => { /* dismissed */ }
      );
      return;
    }

    // Field has a value that matches saved → do nothing
    const matches = valuesToShow.some((v) =>
      matchesControlValue(element, formatValueForElement(element, v.value, bestMatch.field)),
    );
    if (matches) return;

    // Field has a different value → show "saved value available"
    showSuggestion(
      element,
      valuesToShow,
      `Saved ${fieldLabel}`,
      isInferred,
      (selected) => { void handleAcceptSuggestion(element, selected); },
      () => { /* dismissed */ }
    );
  };

  const onBlur = (e: FocusEvent) => {
    const related = e.relatedTarget as Node | null;
    if (related && (element.contains(related) || targets.some((t) => t === related))) {
      return;
    }
    // Delay to allow click on suggestion
    blurTimer = setTimeout(() => {
      // Keep the chip while focus is inside its dropdown
      if (hasOpenSuggestionDropdown(element)) return;
      hideSuggestion(element);
    }, 200);
  };

  const onKeydown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      hideSuggestion(element);
    } else if (e.key === 'ArrowDown' && openSuggestionDropdown(element)) {
      // Only block the key if a dropdown actually opened
      e.preventDefault();
    }
  };

  // Clearing the field (e.g. with Backspace) brings the suggestion back
  const onInput = () => {
    if (getControlValue(element).trim() === '') onFocus();
  };

  const focusEvent = usesGroupFocus ? 'focusin' : 'focus';
  const blurEvent = usesGroupFocus ? 'focusout' : 'blur';

  for (const target of targets) {
    target.addEventListener(focusEvent, onFocus);
    target.addEventListener(blurEvent, onBlur);
    target.addEventListener('keydown', onKeydown);
    target.addEventListener('input', onInput);
  }

  const cleanup = () => {
    clearTimeout(blurTimer);
    for (const target of targets) {
      target.removeEventListener(focusEvent, onFocus);
      target.removeEventListener(blurEvent, onBlur);
      target.removeEventListener('keydown', onKeydown);
      target.removeEventListener('input', onInput);
    }
    hideSuggestion(element);
  };

  autofillFields.set(element, { classifications, cleanup });

  // If field (or a member of its group) is currently focused, show suggestion immediately
  const activeEl = document.activeElement;
  if (activeEl === element || (activeEl && (element.contains(activeEl) || targets.includes(activeEl as HTMLElement)))) {
    onFocus();
  }

  return classifications;
}

/**
 * Handle when a user accepts a suggestion.
 */
async function handleAcceptSuggestion(
  field: HTMLElement,
  savedValue: SavedValue
): Promise<void> {
  // Set the value (normalized for target element constraints)
  const formatted = formatValueForElement(field, savedValue.value, savedValue.field);
  const applied = await applyControlValue(field, formatted);
  if (!applied) {
    logger.debug(`Could not apply suggestion for field: ${savedValue.field}`);
    return;
  }

  // Update usage count
  sendMessage({
    type: 'UPDATE_VALUE',
    payload: {
      id: savedValue.id,
      updates: {
        lastUsedAt: Date.now(),
        usageCount: savedValue.usageCount + 1,
      },
    },
  }).catch((err) => logger.error('Failed to update usage count', err));

  logger.info(`Autofilled field: ${savedValue.field}`);
}

/**
 * Try to derive values from related fields.
 * E.g., full_name → first_name, last_name
 */
async function getInferredValues(
  field: string,
  activeProfileId?: string,
  includeFallback = true,
): Promise<SavedValue[]> {
  const profilePayload = activeProfileId
    ? { profileId: activeProfileId, includeFallback }
    : {};

  // If looking for first_name and full_name exists, derive it
  if (field === 'first_name' || field === 'last_name' || field === 'middle_name') {
    try {
      const response = await sendMessage<SavedValue[]>({
        type: 'GET_VALUES_FOR_FIELD',
        payload: { field: 'full_name', ...profilePayload },
      });

      if (response.success && response.data && response.data.length > 0) {
        const fullName = response.data[0];
        const parts = splitFullName(fullName.value);

        let inferredValue = '';
        if (field === 'first_name') inferredValue = parts.first;
        else if (field === 'last_name') inferredValue = parts.last;
        else if (field === 'middle_name') inferredValue = parts.middle ?? '';

        if (inferredValue) {
          return [{
            id: `inferred-${field}-${fullName.id}`,
            field: field as SavedValue['field'],
            value: inferredValue,
            label: `From "${fullName.value}"`,
            profileId: fullName.profileId,
            createdAt: fullName.createdAt,
            updatedAt: fullName.updatedAt,
            usageCount: 0,
          }];
        }
      }
    } catch {
      // Inference failed — not critical
    }
  }

  // If looking for full_name and first+last exist, combine
  if (field === 'full_name') {
    try {
      const firstResp = await sendMessage<SavedValue[]>({
        type: 'GET_VALUES_FOR_FIELD',
        payload: { field: 'first_name', ...profilePayload },
      });
      const lastResp = await sendMessage<SavedValue[]>({
        type: 'GET_VALUES_FOR_FIELD',
        payload: { field: 'last_name', ...profilePayload },
      });

      if (firstResp.success && firstResp.data?.length && lastResp.success && lastResp.data?.length) {
        const combined = `${firstResp.data[0].value} ${lastResp.data[0].value}`;
        return [{
          id: `inferred-full_name`,
          field: 'full_name',
          value: combined,
          label: 'Combined from First + Last',
          profileId: firstResp.data[0].profileId,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          usageCount: 0,
        }];
      }
    } catch {
      // Inference failed
    }
  }

  return [];
}


/**
 * Fill empty, visible, non-sensitive fields using high-confidence saved values.
 */
export async function fillEntireForm(
  customMappings: FieldOverride[],
  hostname: string,
  threshold: number,
  activeProfileId?: string,
): Promise<number> {
  const elements = detectFields();
  let filledCount = 0;

  for (const element of elements) {
    if (!element.isConnected || isSensitiveElement(element)) continue;

    if (
      element instanceof HTMLInputElement &&
      !['text', 'email', 'tel', 'url', 'search', 'number', 'date', 'radio'].includes(element.type.toLowerCase())
    ) continue;

    if (getControlValue(element).trim() !== '') continue;

    const metadata = extractFieldMetadata(element);
    if (isSensitiveText(metadata.combinedText)) continue;
    const classifications = classifyField(
      metadata,
      customMappings,
      hostname,
      getSiblingFieldLabels(element),
    );

    const bestMatch = classifications[0];
    if (!bestMatch || bestMatch.confidence < threshold) continue;

    let values: SavedValue[] = [];

    try {
      const response = await sendMessage<SavedValue[]>({
        type: 'GET_VALUES_FOR_FIELD',
        payload: {
          field: bestMatch.field,
          ...(activeProfileId ? { profileId: activeProfileId, includeFallback: false } : {}),
        },
      });

      if (response.success && response.data) {
        values = response.data;
      }

      if (values.length === 0) {
        values = await getInferredValues(bestMatch.field, activeProfileId, !activeProfileId);
      }
    } catch (error) {
      logger.error('Failed to retrieve value for bulk autofill', error);
      continue;
    }

    if (!element.isConnected || isSensitiveElement(element)) continue;
    if (getControlValue(element).trim() !== '') continue;

    const value = values[0];
    if (!value?.value) continue;

    if (
      element instanceof HTMLSelectElement &&
      !findMatchingSelectOption(element, value.value)
    ) continue;

    const formatted = formatValueForElement(element, value.value, bestMatch.field);
    const applied = await applyControlValue(element, formatted);

    if (!applied || !matchesControlValue(element, formatted)) continue;

    filledCount++;

    if (!value.id.startsWith('inferred-')) {
      void sendMessage({
        type: 'UPDATE_VALUE',
        payload: {
          id: value.id,
          updates: {
            lastUsedAt: Date.now(),
            usageCount: value.usageCount + 1,
          },
        },
      });
    }
  }

  logger.info(`Fill Entire Form completed: ${filledCount} fields filled`);
  return filledCount;
}
/**
 * Get classifications for a field (if already processed).
 */
export function getFieldClassifications(element: HTMLElement): FieldClassification[] {
  return autofillFields.get(element)?.classifications ?? [];
}

/**
 * Clean up autofill handlers for a field.
 */
export function cleanupField(element: HTMLElement): void {
  const data = autofillFields.get(element);
  if (data) {
    data.cleanup();
    autofillFields.delete(element);
  }
}

// ─── Interactive Form-Fill Preview & Selective Apply ─────────────────

const SUPPORTED_PREVIEW_INPUT_TYPES = new Set([
  'text',
  'email',
  'tel',
  'url',
  'search',
  'number',
  'date',
  'radio',
]);

interface PreviewElementReference {
  element: HTMLElement;
  semanticField: SemanticField;
  initialValue: string;
}

interface FillPreviewContext {
  id: string;
  elements: Map<string, PreviewElementReference>;
  isApplying: boolean;
}

let activePreviewContext: FillPreviewContext | null = null;
let previewSequence = 0;

function createPreviewId(): string {
  previewSequence++;
  const suffix =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now()}-${previewSequence}`;
  return `sf-preview-${suffix}`;
}

function isElementUnavailableForFill(element: HTMLElement): boolean {
  if (
    !element.isConnected ||
    element.matches(':disabled') ||
    element.getAttribute('aria-disabled') === 'true' ||
    element.getAttribute('aria-readonly') === 'true' ||
    element.getAttribute('contenteditable') === 'false' ||
    isSensitiveElement(element)
  ) {
    return true;
  }
  if (element instanceof HTMLInputElement) {
    if (element.disabled || element.readOnly) return true;
    if (!SUPPORTED_PREVIEW_INPUT_TYPES.has(element.type.toLowerCase())) return true;
  } else if (element instanceof HTMLTextAreaElement) {
    if (element.disabled || element.readOnly) return true;
  } else if (element instanceof HTMLSelectElement) {
    if (element.disabled) return true;
  }
  return false;
}

/**
 * Generate a non-mutating preview of form-fill candidates for the current page.
 * Never modifies input values, dispatches events, or mutates the DOM.
 */
export async function generateFillPreview(
  customMappings: FieldOverride[],
  hostname: string,
  activeProfileId?: string,
): Promise<FillPreviewResult> {
  if (activePreviewContext?.isApplying) {
    throw new Error('A selected fill is already in progress. Try previewing again shortly.');
  }

  const previewId = createPreviewId();
  const context: FillPreviewContext = {
    id: previewId,
    elements: new Map(),
    isApplying: false,
  };
  activePreviewContext = context;
  const fields: FillPreviewField[] = [];
  let excludedCount = 0;
  const elements = detectFields(document, {
    onExcluded: () => {
      excludedCount++;
    },
  });
  const seenElements = new Set<HTMLElement>();

  try {
    for (let index = 0; index < elements.length; index++) {
      const element = elements[index];
      if (seenElements.has(element)) continue;
      seenElements.add(element);

      if (isElementUnavailableForFill(element)) {
        excludedCount++;
        continue;
      }
      const initialValue = getControlValue(element);

      const metadata = extractFieldMetadata(element);
      if (isSensitiveText(metadata.combinedText)) {
        excludedCount++;
        continue;
      }

      const classifications = classifyField(
        metadata,
        customMappings,
        hostname,
        getSiblingFieldLabels(element),
      );
      const bestMatch = classifications[0];
      if (!bestMatch) {
        excludedCount++;
        continue;
      }

      const response = await sendMessage<SavedValue[]>({
        type: 'GET_VALUES_FOR_FIELD',
        payload: {
          field: bestMatch.field,
          ...(activeProfileId ? { profileId: activeProfileId, includeFallback: true } : {}),
        },
      });
      if (!response.success) {
        throw new Error(response.error ?? 'Unable to retrieve saved values for preview.');
      }
      if (!Array.isArray(response.data)) {
        throw new Error('Received invalid saved values while preparing the preview.');
      }

      const savedValues = response.data.filter(
        (value) =>
          value.field === bestMatch.field &&
          typeof value.id === 'string' &&
          value.id.length > 0 &&
          typeof value.value === 'string' &&
          value.value.trim().length > 0,
      );
      const uniqueValues = savedValues.filter(
        (value, valueIndex) =>
          savedValues.findIndex((candidate) => candidate.id === value.id) === valueIndex,
      );
      if (
        !element.isConnected ||
        getControlValue(element) !== initialValue ||
        uniqueValues.length === 0
      ) {
        excludedCount++;
        continue;
      }

      const elementId = `${previewId}:${index}`;
      const fieldEntry = FIELD_TAXONOMY.find((entry) => entry.key === bestMatch.field);
      const label =
        metadata.label ||
        metadata.ariaLabel ||
        metadata.placeholder ||
        fieldEntry?.label ||
        bestMatch.field;

      fields.push({
        elementId,
        index,
        label,
        semanticField: bestMatch.field,
        confidence: bestMatch.confidence,
        source: bestMatch.source,
        selectedValueId: uniqueValues[0].id,
        availableValues: uniqueValues.map((value) => ({
          id: value.id,
          value: value.value,
          ...(value.label ? { label: value.label } : {}),
        })),
      });
      context.elements.set(elementId, {
        element,
        semanticField: bestMatch.field,
        initialValue,
      });
    }

    return { previewId, fields, excludedCount };
  } catch (error) {
    if (activePreviewContext === context) activePreviewContext = null;
    throw error;
  }
}

/**
 * Apply autofill only to explicitly selected preview fields and value IDs.
 * Revalidates DOM eligibility and authorized saved values before writing.
 * Never falls back to filling unselected or entire-form fields.
 */
export async function applySelectedFill(
  previewId: string,
  selections: ApplyFillSelection[],
  customMappings: FieldOverride[],
  hostname: string,
  activeProfileId?: string,
): Promise<ApplyFillResult> {
  if (!Array.isArray(selections) || selections.length === 0) {
    return { count: 0, filledIds: [], skippedIds: [] };
  }

  const skippedIds: string[] = [];
  const context = activePreviewContext;
  if (!context || context.id !== previewId || context.isApplying) {
    return {
      count: 0,
      filledIds: [],
      skippedIds: selections.map((selection) =>
        selection && typeof selection.elementId === 'string' ? selection.elementId : '',
      ),
    };
  }

  const filledIds: string[] = [];
  const processedIds = new Set<string>();

  context.isApplying = true;
  try {
    for (const selection of selections) {
      if (!selection || typeof selection.elementId !== 'string' || typeof selection.valueId !== 'string') {
        skippedIds.push('');
        continue;
      }

      if (processedIds.has(selection.elementId)) {
        skippedIds.push(selection.elementId);
        continue;
      }
      processedIds.add(selection.elementId);

      if (activePreviewContext !== context) {
        skippedIds.push(selection.elementId);
        continue;
      }

      const reference = context.elements.get(selection.elementId);
      const element = reference?.element;
      if (!element || isElementUnavailableForFill(element)) {
        skippedIds.push(selection.elementId);
        continue;
      }
      if (getControlValue(element) !== reference.initialValue) {
        skippedIds.push(selection.elementId);
        continue;
      }

      const metadata = extractFieldMetadata(element);
      if (isSensitiveText(metadata.combinedText)) {
        skippedIds.push(selection.elementId);
        continue;
      }

      const classifications = classifyField(
        metadata,
        customMappings,
        hostname,
        getSiblingFieldLabels(element),
      );
      const bestMatch = classifications[0];
      if (!bestMatch || bestMatch.field !== reference.semanticField) {
        skippedIds.push(selection.elementId);
        continue;
      }

      let response: ExtensionResponse<SavedValue[]>;
      try {
        response = await sendMessage<SavedValue[]>({
          type: 'GET_VALUES_FOR_FIELD',
          payload: {
            field: bestMatch.field,
            ...(activeProfileId ? { profileId: activeProfileId, includeFallback: true } : {}),
          },
        });
      } catch (err) {
        logger.error('Failed to validate selected value for apply', err);
        skippedIds.push(selection.elementId);
        continue;
      }
      if (!response.success || !Array.isArray(response.data)) {
        logger.error('Unable to validate selected saved value for apply', response.error);
        skippedIds.push(selection.elementId);
        continue;
      }

      if (
        activePreviewContext !== context ||
        isElementUnavailableForFill(element) ||
        getControlValue(element) !== reference.initialValue
      ) {
        skippedIds.push(selection.elementId);
        continue;
      }

      const chosen = response.data.find(
        (value) =>
          value.id === selection.valueId &&
          value.field === reference.semanticField &&
          typeof value.value === 'string' &&
          value.value.trim().length > 0,
      );
      if (!chosen) {
        skippedIds.push(selection.elementId);
        continue;
      }

      let applied = false;
      try {
        applied = await applyControlValue(element, chosen.value);
      } catch (err) {
        logger.error('Failed to apply selected saved value', err);
      }
      if (
        applied &&
        activePreviewContext === context &&
        element.isConnected &&
        matchesControlValue(element, chosen.value)
      ) {
        filledIds.push(selection.elementId);
        void sendMessage({
          type: 'UPDATE_VALUE',
          payload: {
            id: chosen.id,
            updates: {
              lastUsedAt: Date.now(),
              usageCount: (Number.isFinite(chosen.usageCount) ? chosen.usageCount : 0) + 1,
            },
          },
        });
      } else {
        skippedIds.push(selection.elementId);
      }
    }
  } finally {
    context.isApplying = false;
  }

  return {
    count: filledIds.length,
    filledIds,
    skippedIds,
  };
}

// ─── Helpers ─────────────────────────────────────────────────────────

function sendMessage<T>(message: ExtensionMessage): Promise<ExtensionResponse<T>> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response: ExtensionResponse<T>) => {
      if (chrome.runtime.lastError) {
        resolve({ success: false, error: chrome.runtime.lastError.message });
      } else {
        resolve(response ?? { success: false, error: 'No response' });
      }
    });
  });
}
