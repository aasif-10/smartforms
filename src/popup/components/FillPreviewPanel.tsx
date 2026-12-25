import React, { useEffect, useRef, useState } from 'react';
import type {
  ApplyFillRequest,
  ApplyFillResult,
  ApplyFillSelection,
  ClassificationSource,
  FillPreviewField,
  FillPreviewResult,
} from '../../shared/types';
import { FIELD_TAXONOMY } from '../../shared/constants/taxonomy';

interface FillPreviewPanelProps {
  onLoadPreview: () => Promise<FillPreviewResult>;
  onApplySelected: (request: ApplyFillRequest) => Promise<ApplyFillResult>;
  onClose: () => void;
}

const CLASSIFICATION_SOURCES: readonly ClassificationSource[] = [
  'exact',
  'alias',
  'autocomplete',
  'metadata',
  'fuzzy',
  'custom_mapping',
  'ai',
];

function isFillPreviewResult(value: unknown): value is FillPreviewResult {
  if (!value || typeof value !== 'object') return false;
  const result = value as Partial<FillPreviewResult>;
  if (
    typeof result.previewId !== 'string' ||
    result.previewId.length === 0 ||
    !Number.isInteger(result.excludedCount) ||
    (result.excludedCount ?? -1) < 0 ||
    !Array.isArray(result.fields)
  ) {
    return false;
  }

  const seenElementIds = new Set<string>();
  const seenIndexes = new Set<number>();
  return result.fields.every((field) => {
    if (
      !field ||
      typeof field.elementId !== 'string' ||
      field.elementId.length === 0 ||
      !field.elementId.startsWith(`${result.previewId}:`) ||
      seenElementIds.has(field.elementId) ||
      !Number.isInteger(field.index) ||
      field.index < 0 ||
      seenIndexes.has(field.index) ||
      typeof field.label !== 'string' ||
      field.label.trim().length === 0 ||
      typeof field.semanticField !== 'string' ||
      field.semanticField.trim().length === 0 ||
      !Number.isFinite(field.confidence) ||
      field.confidence < 0 ||
      field.confidence > 1 ||
      !CLASSIFICATION_SOURCES.includes(field.source) ||
      !Array.isArray(field.availableValues) ||
      field.availableValues.length === 0
    ) {
      return false;
    }

    seenElementIds.add(field.elementId);
    seenIndexes.add(field.index);
    const seenValueIds = new Set<string>();
    const availableValuesAreValid = field.availableValues.every((option) => {
      if (
        !option ||
        typeof option.id !== 'string' ||
        option.id.length === 0 ||
        seenValueIds.has(option.id) ||
        typeof option.value !== 'string' ||
        (option.label !== undefined && typeof option.label !== 'string')
      ) {
        return false;
      }
      seenValueIds.add(option.id);
      return true;
    });

    return (
      availableValuesAreValid &&
      seenValueIds.has(field.selectedValueId)
    );
  });
}

function isApplyFillResult(value: unknown): value is ApplyFillResult {
  if (!value || typeof value !== 'object') return false;
  const result = value as Partial<ApplyFillResult>;
  return (
    Number.isInteger(result.count) &&
    (result.count ?? -1) >= 0 &&
    Array.isArray(result.filledIds) &&
    Array.isArray(result.skippedIds) &&
    result.filledIds.length === result.count &&
    result.filledIds.every((id) => typeof id === 'string') &&
    result.skippedIds.every((id) => typeof id === 'string')
  );
}

function getErrorMessage(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : fallback;
  if (message.toLowerCase().includes('vault is locked')) {
    return 'The vault is locked. Unlock it before previewing saved values.';
  }
  return message;
}

function getConfidenceBadge(confidence: number): { label: string; className: string } {
  const pct = Math.round(confidence * 100);
  if (confidence >= 0.85) {
    return { label: `High (${pct}%)`, className: 'sf-confidence-high' };
  }
  if (confidence >= 0.6) {
    return { label: `Medium (${pct}%)`, className: 'sf-confidence-medium' };
  }
  return { label: `Low (${pct}%)`, className: 'sf-confidence-low' };
}

export const FillPreviewPanel: React.FC<FillPreviewPanelProps> = ({
  onLoadPreview,
  onApplySelected,
  onClose,
}) => {
  const [fields, setFields] = useState<FillPreviewField[]>([]);
  const [excludedCount, setExcludedCount] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [valueOverrides, setValueOverrides] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [applicationMessage, setApplicationMessage] = useState<{
    text: string;
    partial: boolean;
  } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setApplicationMessage(null);

    onLoadPreview()
      .then((result: unknown) => {
        if (!active) return;
        if (!isFillPreviewResult(result)) {
          setFields([]);
          setSelectedIds(new Set());
          setValueOverrides({});
          setPreviewId(null);
          setError('The page returned an invalid preview. Close this panel and try again.');
          return;
        }

        setPreviewId(result.previewId);
        setFields(result.fields);
        setExcludedCount(result.excludedCount);
        setSelectedIds(new Set(result.fields.map((field) => field.elementId)));
        const initialOverrides: Record<string, string> = {};
        for (const field of result.fields) {
          initialOverrides[field.elementId] = field.selectedValueId;
        }
        setValueOverrides(initialOverrides);
      })
      .catch((err) => {
        if (!active) return;
        setError(getErrorMessage(err, 'Unable to preview form fields.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [onLoadPreview]);

  useEffect(() => {
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();
    return () => {
      if (returnFocusRef.current?.isConnected) returnFocusRef.current.focus();
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applying) {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;

      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])',
      );
      if (!focusable?.length) {
        e.preventDefault();
        closeButtonRef.current?.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && (document.activeElement === first || !dialogRef.current?.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !dialogRef.current?.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [applying, onClose]);

  const toggleField = (elementId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(elementId)) {
        next.delete(elementId);
      } else {
        next.add(elementId);
      }
      return next;
    });
  };

  const allSelected = fields.length > 0 && selectedIds.size === fields.length;

  const handleToggleAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(fields.map((f) => f.elementId)));
    }
  };

  const handleValueChange = (elementId: string, valueId: string) => {
    setValueOverrides((prev) => ({
      ...prev,
      [elementId]: valueId,
    }));
  };

  const handleApply = async () => {
    if (applying || selectedIds.size === 0) return;
    setApplying(true);
    setError(null);
    setApplicationMessage(null);

    const selections: ApplyFillSelection[] = fields
      .filter((f) => selectedIds.has(f.elementId))
      .map((f) => ({
        elementId: f.elementId,
        valueId: valueOverrides[f.elementId] ?? f.selectedValueId,
      }));

    try {
      if (!previewId) {
        throw new Error('This preview is no longer valid. Close it and preview the page again.');
      }
      const result: unknown = await onApplySelected({ previewId, selections });
      if (!isApplyFillResult(result)) {
        throw new Error('The page returned an invalid result while applying the preview.');
      }
      const skippedCount = result.skippedIds.length;
      const text = `Filled ${result.count} field${result.count === 1 ? '' : 's'}${
        skippedCount > 0 ? `; ${skippedCount} skipped.` : '.'
      }`;
      setApplicationMessage({ text, partial: skippedCount > 0 });
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to apply selected fields.'));
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      className="sf-confirm-backdrop"
      onClick={() => !applying && onClose()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="sf-preview-title"
      aria-describedby="sf-preview-summary"
    >
      <div
        className="sf-confirm-dialog sf-preview-modal"
        onClick={(e) => e.stopPropagation()}
        ref={dialogRef}
      >
        <div className="sf-dedup-header">
          <div>
            <h2 id="sf-preview-title" className="sf-confirm-title">
              Form-Fill Preview
            </h2>
            <p id="sf-preview-summary" className="sf-dedup-subtitle">
              {loading
                ? 'Inspecting page fields...'
                : `${fields.length + excludedCount} detected · ${fields.length} matched · ${selectedIds.size} selected · ${excludedCount} excluded`}
            </p>
          </div>
          <button
            type="button"
            className="sf-btn sf-btn-secondary sf-dedup-close"
            onClick={() => !applying && onClose()}
            aria-disabled={applying}
            aria-label="Close form-fill preview"
            ref={closeButtonRef}
          >
            ✕
          </button>
        </div>

        {applicationMessage && (
          <div
            className={`sf-dedup-banner ${applicationMessage.partial ? 'sf-dedup-warning' : 'sf-dedup-success'}`}
            role="status"
            aria-live="polite"
          >
            {applicationMessage.text}
          </div>
        )}

        {error && (
          <div className="sf-dedup-banner sf-dedup-error" role="alert">
            {error}
          </div>
        )}

        {loading ? (
          <div className="sf-loading" role="status" aria-label="Loading form preview">
            <div className="sf-spinner" />
          </div>
        ) : fields.length === 0 ? (
          <div className="sf-dedup-empty" role="status">
            <p className="sf-dedup-empty-title">No matching fields found</p>
            <p className="sf-dedup-empty-subtitle">
              No eligible form fields with saved values were detected on this page.
            </p>
          </div>
        ) : (
          <>
            <div className="sf-preview-toolbar">
              <button
                type="button"
                className="sf-btn sf-btn-secondary"
                onClick={handleToggleAll}
                disabled={applying}
              >
                {allSelected ? 'Deselect All' : 'Select All'}
              </button>
              <span className="sf-preview-count">
                {selectedIds.size} of {fields.length} to fill
              </span>
            </div>

            <div className="sf-preview-list" role="list">
              {fields.map((field) => {
                const isSelected = selectedIds.has(field.elementId);
                const badge = getConfidenceBadge(field.confidence);
                const taxonomyLabel =
                  FIELD_TAXONOMY.find((t) => t.key === field.semanticField)?.label ??
                  field.semanticField;
                const currentValueId = valueOverrides[field.elementId] ?? field.selectedValueId;

                return (
                  <div key={field.elementId} className="sf-preview-item" role="listitem">
                    <div className="sf-preview-item-header">
                      <label className="sf-preview-checkbox-label">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={applying}
                          onChange={() => toggleField(field.elementId)}
                          aria-label={`Select ${field.label}`}
                        />
                        <span className="sf-preview-field-label">{field.label}</span>
                      </label>
                      <span
                        className={`sf-confidence-badge ${badge.className}`}
                        aria-label={`Match confidence: ${badge.label}`}
                      >
                        {badge.label}
                      </span>
                    </div>

                    <div className="sf-preview-item-meta">
                      <span aria-label={`Field type: ${taxonomyLabel}`}>{taxonomyLabel}</span>
                      <span aria-label={`Match source: ${field.source}`}>Source: {field.source}</span>
                    </div>

                    <select
                      className="sf-preview-select"
                      value={currentValueId}
                      disabled={applying || !isSelected}
                      onChange={(e) => handleValueChange(field.elementId, e.target.value)}
                      aria-label={`Value for ${field.label}`}
                    >
                      {field.availableValues.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label ? `${opt.value} (${opt.label})` : opt.value}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
          </>
        )}

        <div className="sf-confirm-actions sf-dedup-actions">
          <button
            type="button"
            className="sf-btn sf-btn-secondary"
            onClick={onClose}
            disabled={applying}
          >
            Close
          </button>
          {fields.length > 0 && (
            <button
              type="button"
              className="sf-btn sf-btn-primary"
              onClick={handleApply}
              disabled={applying || selectedIds.size === 0}
            >
              {applying ? 'Applying...' : 'Apply Selected'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
