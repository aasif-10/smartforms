/**
 * SmartForm Saver — Save Prompt Manager
 *
 * Manages the flow of prompting users to save new values.
 * Triggers on blur/change events when a new value is detected.
 *
 * Rules:
 * - Never prompt for sensitive fields
 * - Never prompt for empty values
 * - Don't re-prompt the same value on the same field
 * - Debounce to avoid prompting during active typing
 * - After save, store a custom mapping if the user disambiguated
 */

import { DEFAULT_PROFILE_ID } from '../shared/types';
import type {
  ExtensionMessage,
  ExtensionResponse,
  SavedValue,
  FieldOverride,
  SemanticField,
} from '../shared/types';
import { detectFields, extractFieldMetadata, getSiblingFieldLabels } from './field-detector';
import { classifyField } from '../shared/classifier/field-classifier';
import { FIELD_TAXONOMY } from '../shared/constants/taxonomy';
import { isSensitiveElement, isSensitiveText } from '../shared/constants/sensitive';
import {
  getControlValue,
  getRadioGroupMembers,
  isAriaDropdown,
  isAriaRadioGroup,
  isRadioInput,
} from './control-utils';
import { showSaveDialog, hideSaveDialog } from './ui/save-dialog';
import type { SaveDialogResult } from './ui/save-dialog';
import { showBatchSaveDialog, hideBatchSaveDialog } from './ui/batch-save-dialog';
import type { BatchSaveItem } from './ui/batch-save-dialog';
import { generateId } from '../shared/utils/id';
import { logger } from '../shared/utils/logger';

/** Track fields with save-prompt handlers attached. */
const promptFields = new WeakMap<HTMLElement, () => void>();

/** Track values already prompted to avoid re-prompting. */
const promptedValues = new Set<string>();

/** Debounce timers per field. */
const promptTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** Active form-submit capture cleanup handler. */
let submitCaptureCleanup: (() => void) | null = null;

/**
 * Collect newly entered, unsaved, non-sensitive values from a submitted form.
 */
export async function collectUnsavedFormItems(
  form: HTMLFormElement,
  customMappings: FieldOverride[],
  hostname: string,
  activeProfileId = DEFAULT_PROFILE_ID,
): Promise<BatchSaveItem[]> {
  const controls = detectFields().filter((el) => form.contains(el));
  const seen = new Set<string>();
  const items: BatchSaveItem[] = [];

  for (const element of controls) {
    if (!element.isConnected || isSensitiveElement(element)) continue;

    const value = getControlValue(element).trim();
    if (!value) continue;

    const metadata = extractFieldMetadata(element);
    if (isSensitiveText(metadata.combinedText)) continue;

    const classifications = classifyField(
      metadata,
      customMappings,
      hostname,
      getSiblingFieldLabels(element),
    );
    const bestMatch = classifications[0];
    if (!bestMatch) continue;

    const dedupeKey = `${bestMatch.field}:${value}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    try {
      const response = await sendMessage<SavedValue[] | SavedValue | null>({
        type: 'GET_VALUES_FOR_FIELD',
        payload: {
          field: bestMatch.field,
          profileId: activeProfileId,
          includeFallback: false,
        },
      });
      if (!response.success && response.error?.toLowerCase().includes('locked')) {
        return [];
      }
      if (response.success && response.data) {
        const existing = Array.isArray(response.data) ? response.data : [response.data];
        if (existing.some((v) => v.value === value)) {
          continue;
        }
      }
    } catch {
      // Keep item queued if check fails
    }

    const entry = FIELD_TAXONOMY.find((e) => e.key === bestMatch.field);
    items.push({
      id: generateId(),
      field: bestMatch.field,
      value,
      label: entry?.label ?? bestMatch.field,
    });
  }

  return items;
}

/**
 * Attach a capture-phase `submit` listener on `document` that queues unsaved
 * non-sensitive form values into a batch review bar.
 */
export function attachFormSubmitCapture(
  customMappings: FieldOverride[],
  hostname: string,
  activeProfileId = DEFAULT_PROFILE_ID,
): void {
  detachFormSubmitCapture();

  let active = true;
  const handleSubmit = (event: Event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !active) return;

    void collectUnsavedFormItems(form, customMappings, hostname, activeProfileId).then((items) => {
      if (!active || items.length === 0) return;
      showBatchSaveDialog(items, async (selected) => {
        for (const entry of selected) {
          await saveNewValue(entry.field, entry.value, hostname, activeProfileId);
        }
      });
    });
  };

  document.addEventListener('submit', handleSubmit, true);
  submitCaptureCleanup = () => {
    active = false;
    document.removeEventListener('submit', handleSubmit, true);
    hideBatchSaveDialog();
  };
}

/**
 * Detach the active form-submit capture listener and close any review bar.
 */
export function detachFormSubmitCapture(): void {
  if (submitCaptureCleanup) {
    submitCaptureCleanup();
    submitCaptureCleanup = null;
  }
}

/**
 * Attach save-prompt behavior to a field.
 */
export function attachSavePrompt(
  element: HTMLElement,
  customMappings: FieldOverride[],
  hostname: string,
  activeProfileId = DEFAULT_PROFILE_ID,
): void {
  if (promptFields.has(element)) return;

  const radioMembers = isRadioInput(element) ? getRadioGroupMembers(element) : [];
  const targets: HTMLElement[] = radioMembers.length > 0 ? radioMembers : [element];
  const isAriaGroupOrDropdown = isAriaRadioGroup(element) || isAriaDropdown(element);

  let active = true;
  const isActive = () => active && element.isConnected;

  const scheduleCheck = () => {
    const existingTimer = promptTimers.get(element);
    if (existingTimer) clearTimeout(existingTimer);

    const timer = setTimeout(() => {
      void checkAndPrompt(element, customMappings, hostname, isActive, activeProfileId);
    }, 500);

    promptTimers.set(element, timer);
  };

  const handleBlur = (e: FocusEvent) => {
    const related = e.relatedTarget as Node | null;
    if (related && (element.contains(related) || targets.some((t) => t === related))) {
      return;
    }
    scheduleCheck();
  };

  const handleChange = () => {
    scheduleCheck();
  };

  const handleAriaClick = (e: MouseEvent) => {
    const target = e.target as Element | null;
    if (!target) return;
    if (target.closest('[role="radio"], [role="option"]')) {
      scheduleCheck();
    }
  };

  const blurEvent = isAriaGroupOrDropdown ? 'focusout' : 'blur';

  for (const target of targets) {
    target.addEventListener(blurEvent, handleBlur);
    target.addEventListener('change', handleChange);
    if (isAriaGroupOrDropdown) {
      target.addEventListener('click', handleAriaClick);
    }
  }

  const cleanup = () => {
    active = false;
    for (const target of targets) {
      target.removeEventListener(blurEvent, handleBlur);
      target.removeEventListener('change', handleChange);
      if (isAriaGroupOrDropdown) {
        target.removeEventListener('click', handleAriaClick);
      }
    }
    hideSaveDialog(element);
    const timer = promptTimers.get(element);
    clearTimeout(timer);
    promptTimers.delete(element);
  };

  promptFields.set(element, cleanup);
}

/**
 * Clean up save-prompt handlers for a field.
 */
export function detachSavePrompt(element: HTMLElement): void {
  const cleanup = promptFields.get(element);
  if (cleanup) {
    cleanup();
    promptFields.delete(element);
  }
}

/**
 * Check if a field has a new value worth saving and show the prompt.
 */
async function checkAndPrompt(
  element: HTMLElement,
  customMappings: FieldOverride[],
  hostname: string,
  isActive: () => boolean,
  activeProfileId: string,
): Promise<void> {
  if (!isActive()) return;

  // Get current value
  const value = getControlValue(element).trim();

  // Skip empty, very short, or password-like values
  if (!value || value.length < 1) return;
  if (isSensitiveElement(element)) return;

  // Classify the field
  const metadata = extractFieldMetadata(element);
  if (isSensitiveText(metadata.combinedText)) return;
  const siblingLabels = getSiblingFieldLabels(element);
  const classifications = classifyField(metadata, customMappings, hostname, siblingLabels);

  if (classifications.length === 0) return;

  const bestMatch = classifications[0];
  const promptKey = `${getFieldIdentity(element)}:${activeProfileId}:${bestMatch.field}:${value}`;
  if (promptedValues.has(promptKey)) return;

  // Check if this value is already saved in the active profile
  try {
    const response = await sendMessage<SavedValue | null>({
      type: 'GET_VALUES_FOR_FIELD',
      payload: {
        field: bestMatch.field,
        profileId: activeProfileId,
        includeFallback: false,
      },
    });

    if (!isActive()) return;
    if (!response.success && response.error?.toLowerCase().includes('locked')) {
      return;
    }
    if (response.success && response.data) {
      const existing = Array.isArray(response.data) ? response.data : [response.data];
      const alreadySaved = existing.some((v: SavedValue) => v.value === value);
      if (alreadySaved) {
        promptedValues.add(promptKey);
        return;
      }
    }
  } catch {
    // Continue even if check fails
  }

  // A newer configuration (or another in-flight check) may have superseded this one.
  if (!isActive() || promptedValues.has(promptKey)) return;
  promptedValues.add(promptKey);

  showSaveDialog(element, value, classifications, async (result: SaveDialogResult) => {
    if (result.action === 'save' && isActive()) {
      await saveNewValue(result.field, result.value, hostname, activeProfileId);

      // If the user disambiguated, save a custom mapping
      if (bestMatch.confidence < 0.7 && result.field !== bestMatch.field) {
        const primaryLabel = metadata.label || metadata.ariaLabel || metadata.placeholder;
        if (primaryLabel) {
          await saveCustomMapping(primaryLabel, result.field, hostname);
        }
      }
    }
  });
}

/**
 * Save a new value to storage via the background service worker.
 */
async function saveNewValue(
  field: SemanticField,
  value: string,
  hostname: string,
  profileId: string,
): Promise<void> {
  const now = Date.now();
  const newValue: SavedValue = {
    id: generateId(),
    field,
    value,
    profileId,
    source: {
      hostname,
      pageTitle: document.title,
    },
    createdAt: now,
    updatedAt: now,
    usageCount: 0,
  };

  try {
    const response = await sendMessage<void>({
      type: 'SAVE_VALUE',
      payload: { value: newValue },
    });

    if (response.success) {
      logger.info(`Saved new value for field: ${field}`);
    } else {
      logger.error(`Failed to save value: ${response.error}`);
    }
  } catch (err) {
    logger.error('Failed to save value', err);
  }
}

/**
 * Save a custom mapping from user disambiguation.
 */
async function saveCustomMapping(
  pattern: string,
  semanticField: SemanticField,
  hostname: string
): Promise<void> {
  try {
    await sendMessage({
      type: 'SAVE_CUSTOM_MAPPING',
      payload: {
        mapping: {
          id: generateId(),
          pattern: pattern.toLowerCase().trim(),
          semanticField,
          hostname,
          createdAt: Date.now(),
        },
      },
    });
    logger.info(`Saved custom mapping: "${pattern}" → ${semanticField}`);
  } catch {
    // Non-critical
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────

function getFieldIdentity(el: HTMLElement): string {
  return el.getAttribute('name') || el.getAttribute('id') || el.getAttribute('aria-label') || String(Math.random());
}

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
