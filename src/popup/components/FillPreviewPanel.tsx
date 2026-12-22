import React, { useEffect, useState } from 'react';
import type {
  ApplyFillResult,
  ApplyFillSelection,
  FillPreviewField,
  FillPreviewResult,
} from '../../shared/types';
import { FIELD_TAXONOMY } from '../../shared/constants/taxonomy';

interface FillPreviewPanelProps {
  onLoadPreview: () => Promise<FillPreviewResult>;
  onApplySelected: (selections: ApplyFillSelection[]) => Promise<ApplyFillResult>;
  onClose: () => void;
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
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setSuccessMessage(null);

    onLoadPreview()
      .then((result) => {
        if (!active) return;
        const nextFields = Array.isArray(result.fields) ? result.fields : [];
        setFields(nextFields);
        setExcludedCount(result.excludedCount ?? 0);
        setSelectedIds(new Set(nextFields.map((f) => f.elementId)));
        const initialOverrides: Record<string, string> = {};
        for (const f of nextFields) {
          initialOverrides[f.elementId] = f.selectedValueId;
        }
        setValueOverrides(initialOverrides);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to preview form fields.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [onLoadPreview]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applying) {
        onClose();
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
    setSuccessMessage(null);

    const selections: ApplyFillSelection[] = fields
      .filter((f) => selectedIds.has(f.elementId))
      .map((f) => ({
        elementId: f.elementId,
        valueId: valueOverrides[f.elementId] ?? f.selectedValueId,
      }));

    try {
      const result = await onApplySelected(selections);
      const skippedCount = result.skippedIds?.length ?? 0;
      setSuccessMessage(
        `Filled ${result.count} field${result.count === 1 ? '' : 's'}${skippedCount > 0 ? ` (${skippedCount} skipped)` : ''}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply selected fields.');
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
    >
      <div
        className="sf-confirm-dialog sf-preview-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sf-dedup-header">
          <div>
            <h2 id="sf-preview-title" className="sf-confirm-title">
              Form-Fill Preview
            </h2>
            <p className="sf-dedup-subtitle">
              {loading
                ? 'Inspecting page fields...'
                : `${fields.length} match${fields.length === 1 ? '' : 'es'} · ${selectedIds.size} selected · ${excludedCount} excluded`}
            </p>
          </div>
          <button
            type="button"
            className="sf-btn sf-btn-secondary sf-dedup-close"
            onClick={onClose}
            disabled={applying}
            aria-label="Close form-fill preview"
          >
            ✕
          </button>
        </div>

        {successMessage && (
          <div className="sf-dedup-banner sf-dedup-success" role="status" aria-live="polite">
            {successMessage}
          </div>
        )}

        {error && (
          <div className="sf-dedup-banner sf-dedup-error" role="alert">
            {error}
          </div>
        )}

        {loading ? (
          <div className="sf-loading">
            <div className="sf-spinner" aria-label="Loading preview" />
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
                      <span className={`sf-confidence-badge ${badge.className}`}>
                        {badge.label}
                      </span>
                    </div>

                    <div className="sf-preview-item-meta">
                      <span>{taxonomyLabel}</span>
                      <span>Source: {field.source}</span>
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
