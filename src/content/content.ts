/** Keep existing and dynamically added form fields aligned with extension storage. */

import type {
  ExtensionSettings,
  FieldOverride,
  ExtensionMessage,
  ExtensionResponse,
  Profile,
  SavedValue,
  ApplyFillRequest,
} from '../shared/types';
import { DEFAULT_PROFILE_ID, DEFAULT_SETTINGS } from '../shared/types';
import { isSensitiveElement } from '../shared/constants/sensitive';
import { applyControlValue } from './control-utils';
import {
  mountQuickFillPalette,
  unmountQuickFillPalette,
} from './ui/QuickFillCommandPalette';
import { KEYS as STORAGE_KEYS } from '../shared/storage/chrome-storage';
import { isExcludedDomain } from '../shared/utils/excluded-domains';
import { logger } from '../shared/utils/logger';
import { detectFields } from './field-detector';
import { startObserving, stopObserving } from './observer';
import { shouldRunOnPage } from './page-heuristic';
import {
  cleanupField,
  processFieldForAutofill,
  fillEntireForm,
  generateFillPreview,
  applySelectedFill,
} from './autofill';
import { attachSavePrompt, detachSavePrompt } from './save-prompt';
import { destroyShadowContainer } from './ui/shadow-container';

const hostname = window.location.hostname;
const fields = new Map<HTMLElement, AbortController>();
const changedDuringLoad = new Set<string>();
let customMappings: FieldOverride[] = [];
let settings: ExtensionSettings = { ...DEFAULT_SETTINGS };
let initialized = false;
let disposed = false;

function isApplyFillRequest(payload: unknown): payload is ApplyFillRequest {
  if (!payload || typeof payload !== 'object') return false;
  const request = payload as Partial<ApplyFillRequest>;
  return (
    typeof request.previewId === 'string' &&
    request.previewId.length > 0 &&
    Array.isArray(request.selections) &&
    request.selections.every(
      (selection) =>
        Boolean(selection) &&
        typeof selection.elementId === 'string' &&
        selection.elementId.length > 0 &&
        typeof selection.valueId === 'string' &&
        selection.valueId.length > 0,
    )
  );
}

function detachField(field: HTMLElement, controller: AbortController): void {
  controller.abort();
  cleanupField(field);
  detachSavePrompt(field);
  fields.delete(field);
}

function processFields(added: HTMLElement[]): void {
  if (
    disposed ||
    !settings.enabled ||
    isExcludedDomain(hostname, settings.excludedDomains)
  ) {
    return;
  }

  for (const [field, controller] of fields) {
    if (!field.isConnected) detachField(field, controller);
  }

  for (const field of added) {
    if (!field.isConnected || fields.has(field)) continue;

    const controller = new AbortController();
    fields.set(field, controller);

    if (settings.askBeforeSaving) {
      attachSavePrompt(field, customMappings, hostname, settings.activeProfileId);
    }

    if (settings.showAutofillSuggestions) {
      void processFieldForAutofill(
        field,
        customMappings,
        hostname,
        controller.signal,
        settings.activeProfileId,
      ).catch(error => {
        if (!controller.signal.aborted) logger.error('Error processing field', error);
      });
    }
  }
}

function cleanup(): void {
  stopObserving();
  unmountQuickFillPalette();
  for (const [field, controller] of fields) detachField(field, controller);
  destroyShadowContainer();
}

function refreshFields(): void {
  cleanup();
  if (
    !settings.enabled ||
    isExcludedDomain(hostname, settings.excludedDomains) ||
    (!settings.showAutofillSuggestions && !settings.askBeforeSaving)
  ) return;

  // Page-level heuristic: only activate on real forms. Skipping here means
  // the MutationObserver is never attached on search pages, chat apps, etc.
  if (!shouldRunOnPage()) {
    logger.debug('Page does not look like a data-collection form; skipping');
    return;
  }

  startObserving(processFields);
  processFields(detectFields());
}

function applyConfiguration(changes: Record<string, chrome.storage.StorageChange>, area: string): void {
  if (area !== 'local' || disposed) return;
  const settingsChange = changes[STORAGE_KEYS.SETTINGS];
  const mappingsChange = changes[STORAGE_KEYS.MAPPINGS];
  if (!settingsChange && !mappingsChange) return;

  const previous = settings;
  if (settingsChange) {
    if (!initialized) changedDuringLoad.add(STORAGE_KEYS.SETTINGS);
    settings = { ...DEFAULT_SETTINGS, ...settingsChange.newValue as Partial<ExtensionSettings> | undefined };
    logger.setLevel(settings.logLevel);
  }
  if (mappingsChange) {
    if (!initialized) changedDuringLoad.add(STORAGE_KEYS.MAPPINGS);
    customMappings = (mappingsChange.newValue as FieldOverride[] | undefined) ?? [];
  }
  if (initialized && (
    mappingsChange ||
    previous.enabled !== settings.enabled ||
    previous.activeProfileId !== settings.activeProfileId ||
    isExcludedDomain(hostname, previous.excludedDomains) !== isExcludedDomain(hostname, settings.excludedDomains) ||
    previous.showAutofillSuggestions !== settings.showAutofillSuggestions ||
    previous.askBeforeSaving !== settings.askBeforeSaving
  )) {
    refreshFields();
  }
}

chrome.runtime?.onMessage?.addListener?.(
  (
    message: ExtensionMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response: ExtensionResponse) => void,
  ): boolean => {
    if (message.type !== 'FILL_FORM' && message.type !== 'PREVIEW_FILL') return false;

    void (async () => {
      try {
        if (
          !settings.enabled ||
          isExcludedDomain(hostname, settings.excludedDomains)
        ) {
          sendResponse({
            success: false,
            error: 'Autofill is disabled on this page.',
          });
          return;
        }

        if (message.type === 'PREVIEW_FILL') {
          const preview = await generateFillPreview(
            customMappings,
            hostname,
            settings.activeProfileId,
          );
          sendResponse({ success: true, data: preview });
          return;
        }

        if (message.payload !== undefined) {
          if (!isApplyFillRequest(message.payload)) {
            sendResponse({ success: false, error: 'Invalid fill selections payload.' });
            return;
          }
          const result = await applySelectedFill(
            message.payload.previewId,
            message.payload.selections,
            customMappings,
            hostname,
            settings.activeProfileId,
          );
          sendResponse({ success: true, data: result });
          return;
        }

        const count = await fillEntireForm(
          customMappings,
          hostname,
          settings.autoFillThreshold,
          settings.activeProfileId,
        );

        sendResponse({ success: true, data: { count } });
      } catch (error) {
        sendResponse({
          success: false,
          error: error instanceof Error ? error.message : 'Failed to fill form.',
        });
      }
    })();

    return true;
  },
);
async function initialize(): Promise<void> {
  try {
    const stored = await chrome.storage.local.get([STORAGE_KEYS.SETTINGS, STORAGE_KEYS.MAPPINGS]);
    if (!changedDuringLoad.has(STORAGE_KEYS.SETTINGS)) {
      settings = { ...DEFAULT_SETTINGS, ...stored[STORAGE_KEYS.SETTINGS] as Partial<ExtensionSettings> | undefined };
    }
    if (!changedDuringLoad.has(STORAGE_KEYS.MAPPINGS)) {
      customMappings = (stored[STORAGE_KEYS.MAPPINGS] as FieldOverride[] | undefined) ?? [];
    }
  } catch {
    logger.warn('Failed to load extension configuration, using available settings');
  }
  if (disposed) return;
  changedDuringLoad.clear();
  initialized = true;
  logger.setLevel(settings.logLevel);
  refreshFields();
}

function isEligibleQuickFillTarget(el: HTMLElement | null): el is HTMLElement {
  if (!el || !el.isConnected || isSensitiveElement(el)) return false;
  if (el instanceof HTMLInputElement) {
    if (el.disabled || el.readOnly) return false;
    return !['password', 'hidden', 'file', 'submit', 'button', 'reset', 'image'].includes(
      el.type.toLowerCase(),
    );
  }
  if (el instanceof HTMLTextAreaElement) {
    return !el.disabled && !el.readOnly;
  }
  if (el instanceof HTMLSelectElement) {
    return !el.disabled;
  }
  return false;
}

function sendRuntimeMessage<T>(message: ExtensionMessage): Promise<ExtensionResponse<T>> {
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

async function openQuickFillPalette(): Promise<void> {
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const targetField = isEligibleQuickFillTarget(previousFocus) ? previousFocus : null;

  const profilesResp = await sendRuntimeMessage<Profile[]>({ type: 'GET_PROFILES' });
  const profiles = profilesResp.success && profilesResp.data ? profilesResp.data : [];

  mountQuickFillPalette({
    profiles,
    activeProfileId: settings.activeProfileId || DEFAULT_PROFILE_ID,
    hasTargetField: Boolean(targetField),
    onLoadValues: async (profileId: string): Promise<SavedValue[]> => {
      const resp = await sendRuntimeMessage<SavedValue[]>({ type: 'GET_ALL_VALUES' });
      if (!resp.success) {
        throw new Error(resp.error ?? 'Failed to load saved values.');
      }
      const all = resp.data ?? [];
      return all.filter((v) => (v.profileId ?? DEFAULT_PROFILE_ID) === profileId);
    },
    onSelectValue: async (savedValue: SavedValue): Promise<void> => {
      if (targetField && isEligibleQuickFillTarget(targetField)) {
        await applyControlValue(targetField, savedValue.value);
      }
    },
    onFillEntireForm: async (profileId: string): Promise<number> => {
      return fillEntireForm(
        customMappings,
        hostname,
        settings.autoFillThreshold,
        profileId,
      );
    },
    onClose: () => {
      unmountQuickFillPalette();
      if (previousFocus && previousFocus.isConnected) {
        previousFocus.focus();
      }
    },
  });
}

function handleQuickFillShortcut(e: KeyboardEvent): void {
  if (
    disposed ||
    !settings.enabled ||
    settings.enableQuickFillPalette === false ||
    isExcludedDomain(hostname, settings.excludedDomains)
  ) {
    return;
  }

  if (e.altKey && e.shiftKey && e.key.toLowerCase() === 'f') {
    e.preventDefault();
    e.stopPropagation();
    void openQuickFillPalette();
  }
}

document.addEventListener('keydown', handleQuickFillShortcut, true);

chrome.storage.onChanged.addListener(applyConfiguration);

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => void initialize(), { once: true });
} else {
  setTimeout(() => void initialize(), 300);
}

window.addEventListener('unload', () => {
  disposed = true;
  document.removeEventListener('keydown', handleQuickFillShortcut, true);
  chrome.storage.onChanged.removeListener(applyConfiguration);
  cleanup();
}, { once: true });
