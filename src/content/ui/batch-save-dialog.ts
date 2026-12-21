/**
 * SmartForm Saver — Batch Save Review Bar
 *
 * Displays a non-blocking, Shadow DOM-encapsulated review bar after form
 * submission when one or more newly entered, unsaved, non-sensitive values
 * are detected. Strictly Trusted Types safe (no innerHTML / outerHTML).
 */

import type { SemanticField } from '../../shared/types';
import { FIELD_TAXONOMY } from '../../shared/constants/taxonomy';
import { getShadowContainer, removeFromShadow } from './shadow-container';
import { logger } from '../../shared/utils/logger';

export interface BatchSaveItem {
  id: string;
  field: SemanticField;
  value: string;
  label: string;
}

export interface BatchSaveSelection {
  field: SemanticField;
  value: string;
}

let activeBatchDialog: HTMLElement | null = null;

/**
 * Show the batch "Save Form Values" review bar inside the Shadow DOM host.
 */
export function showBatchSaveDialog(
  items: BatchSaveItem[],
  onSave: (selected: BatchSaveSelection[]) => void | Promise<void>,
  onDismiss?: () => void,
): void {
  hideBatchSaveDialog();
  if (items.length === 0) return;

  const shadow = getShadowContainer();
  const container = document.createElement('div');
  container.className = 'sf-overlay sf-batch-save-dialog';
  container.setAttribute('role', 'dialog');
  container.setAttribute('aria-label', 'Save Form Values');
  container.style.position = 'fixed';
  container.style.right = '16px';
  container.style.bottom = '16px';
  container.style.maxWidth = '380px';
  container.style.width = 'calc(100vw - 32px)';
  container.style.zIndex = '2147483647';

  const header = document.createElement('div');
  header.className = 'sf-save-title';
  header.textContent = `Save Form Values (${items.length})`;
  container.appendChild(header);

  const list = document.createElement('div');
  list.className = 'sf-batch-save-list';
  list.style.display = 'flex';
  list.style.flexDirection = 'column';
  list.style.gap = '8px';
  list.style.margin = '8px 0';
  list.style.maxHeight = '220px';
  list.style.overflowY = 'auto';

  const rowControls: Array<{
    checkbox: HTMLInputElement;
    select: HTMLSelectElement;
    value: string;
  }> = [];

  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'sf-batch-save-row';
    row.style.display = 'flex';
    row.style.alignItems = 'center';
    row.style.gap = '8px';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = true;
    checkbox.setAttribute('aria-label', `Include ${item.label}`);

    const select = document.createElement('select');
    select.className = 'sf-batch-save-select';
    select.setAttribute('aria-label', `Field type for ${item.value}`);
    for (const entry of FIELD_TAXONOMY) {
      if (entry.sensitive) continue;
      const option = document.createElement('option');
      option.value = entry.key;
      option.textContent = entry.label;
      if (entry.key === item.field) option.selected = true;
      select.appendChild(option);
    }

    const valueText = document.createElement('span');
    valueText.className = 'sf-save-field-value';
    valueText.textContent = item.value;
    valueText.style.flex = '1';
    valueText.style.overflow = 'hidden';
    valueText.style.textOverflow = 'ellipsis';
    valueText.style.whiteSpace = 'nowrap';

    row.appendChild(checkbox);
    row.appendChild(select);
    row.appendChild(valueText);
    list.appendChild(row);

    rowControls.push({ checkbox, select, value: item.value });
  }

  container.appendChild(list);

  const actions = document.createElement('div');
  actions.className = 'sf-save-actions';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'sf-btn sf-btn-primary';
  saveBtn.dataset.action = 'save-selected';
  saveBtn.textContent = 'Save selected';

  const dismissBtn = document.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.className = 'sf-btn sf-btn-secondary';
  dismissBtn.dataset.action = 'dismiss';
  dismissBtn.textContent = 'Dismiss';

  saveBtn.addEventListener('click', () => {
    const selected: BatchSaveSelection[] = rowControls
      .filter((row) => row.checkbox.checked)
      .map((row) => ({
        field: row.select.value as SemanticField,
        value: row.value,
      }));
    hideBatchSaveDialog();
    if (selected.length > 0) {
      void onSave(selected);
    }
  });

  dismissBtn.addEventListener('click', () => {
    hideBatchSaveDialog();
    onDismiss?.();
  });

  actions.appendChild(saveBtn);
  actions.appendChild(dismissBtn);
  container.appendChild(actions);

  shadow.appendChild(container);
  activeBatchDialog = container;
  logger.debug(`Showing batch save dialog with ${items.length} items`);
}

/**
 * Remove the active batch save review bar, if any.
 */
export function hideBatchSaveDialog(): void {
  if (activeBatchDialog) {
    removeFromShadow(activeBatchDialog);
    activeBatchDialog = null;
  }
}
