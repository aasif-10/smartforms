import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_PROFILE_ID } from '../../shared/types';
import type {
  DeduplicateMergeSelection,
  DeduplicateResult,
  Profile,
  SavedValue,
} from '../../shared/types';
import { FIELD_TAXONOMY } from '../../shared/constants/taxonomy';
import { analyzeDuplicates } from '../../shared/utils/deduplicate';
import { ConfirmDialog } from './ConfirmDialog';

interface DeduplicateModalProps {
  values: SavedValue[];
  profiles: Profile[];
  onMerge: (selections: DeduplicateMergeSelection[]) => Promise<DeduplicateResult>;
  onClose: () => void;
}

function formatLastUsed(lastUsedAt?: number): string {
  if (!lastUsedAt) return 'Never used';
  try {
    return new Date(lastUsedAt).toLocaleDateString();
  } catch {
    return 'Unknown';
  }
}

export const DeduplicateModal: React.FC<DeduplicateModalProps> = ({
  values,
  profiles,
  onMerge,
  onClose,
}) => {
  const analysis = useMemo(() => analyzeDuplicates(values), [values]);
  const [selectedPrimaryByGroup, setSelectedPrimaryByGroup] = useState<Record<string, string>>({});
  const [showConfirm, setShowConfirm] = useState(false);
  const [isMerging, setIsMerging] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const modalRef = useRef<HTMLDivElement>(null);

  // Sync default selections whenever duplicate groups change
  useEffect(() => {
    setSelectedPrimaryByGroup((prev) => {
      const next: Record<string, string> = {};
      for (const group of analysis.groups) {
        const existingSelection = prev[group.key];
        const stillValid = existingSelection && group.entries.some((e) => e.id === existingSelection);
        next[group.key] = stillValid ? existingSelection : group.recommendedPrimaryId;
      }
      return next;
    });
  }, [analysis.groups]);

  // Focus modal on mount and handle Escape key
  useEffect(() => {
    modalRef.current?.focus();
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showConfirm) {
          setShowConfirm(false);
        } else if (!isMerging) {
          onClose();
        }
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [showConfirm, isMerging, onClose]);

  const handleSelectPrimary = (groupKey: string, entryId: string) => {
    setSelectedPrimaryByGroup((prev) => ({
      ...prev,
      [groupKey]: entryId,
    }));
    setErrorMessage(null);
  };

  const buildSelections = (): DeduplicateMergeSelection[] => {
    return analysis.groups.map((group) => {
      const primaryId = selectedPrimaryByGroup[group.key] ?? group.recommendedPrimaryId;
      const removeIds = group.entries.filter((e) => e.id !== primaryId).map((e) => e.id);
      return { primaryId, removeIds };
    });
  };

  const handleConfirmMerge = async () => {
    setShowConfirm(false);
    setIsMerging(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const selections = buildSelections();
      const result = await onMerge(selections);
      if (result.success) {
        setSuccessMessage(
          `Merged ${selections.length} duplicate group${selections.length === 1 ? '' : 's'}: removed ${result.removedCount} redundant entr${result.removedCount === 1 ? 'y' : 'ies'}, kept ${result.preservedCount} primary entr${result.preservedCount === 1 ? 'y' : 'ies'}.`,
        );
      } else {
        setErrorMessage(
          result.error ?? 'Failed to merge duplicate values. Please check your vault status and try again.',
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unexpected error while merging duplicates. Please retry.',
      );
    } finally {
      setIsMerging(false);
    }
  };

  const getFieldLabel = (fieldKey: string): string => {
    return FIELD_TAXONOMY.find((f) => f.key === fieldKey)?.label ?? fieldKey;
  };

  const getProfileName = (profileId: string): string => {
    return profiles.find((p) => p.id === (profileId || DEFAULT_PROFILE_ID))?.name ?? profileId;
  };

  return (
    <div
      className="sf-confirm-backdrop"
      onClick={() => !isMerging && onClose()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="sf-dedup-title"
      aria-describedby="sf-dedup-desc"
    >
      <div
        ref={modalRef}
        className="sf-confirm-dialog sf-dedup-modal"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sf-dedup-header">
          <div>
            <h2 id="sf-dedup-title" className="sf-confirm-title">
              Duplicate Saved Values
            </h2>
            <p id="sf-dedup-desc" className="sf-dedup-subtitle">
              {analysis.totalDuplicateGroups > 0
                ? `${analysis.totalDuplicateGroups} duplicate group${analysis.totalDuplicateGroups === 1 ? '' : 's'} · ${analysis.totalRedundantEntries} redundant entr${analysis.totalRedundantEntries === 1 ? 'y' : 'ies'}`
                : 'Review and merge duplicate saved values'}
            </p>
          </div>
          <button
            type="button"
            className="sf-btn sf-btn-secondary sf-dedup-close"
            onClick={onClose}
            disabled={isMerging}
            aria-label="Close duplicate analyzer"
          >
            ✕
          </button>
        </div>

        {successMessage && (
          <div className="sf-dedup-banner sf-dedup-success" role="status" aria-live="polite">
            {successMessage}
          </div>
        )}

        {errorMessage && (
          <div className="sf-dedup-banner sf-dedup-error" role="alert">
            <p>{errorMessage}</p>
            <p className="sf-dedup-retry-hint">
              Ensure your Security Vault is unlocked and try again.
            </p>
          </div>
        )}

        {analysis.totalDuplicateGroups === 0 ? (
          <div className="sf-dedup-empty" role="status">
            <p className="sf-dedup-empty-title">No duplicates found</p>
            <p className="sf-dedup-empty-subtitle">
              All saved values in this view are unique per field and profile.
            </p>
          </div>
        ) : (
          <div className="sf-dedup-groups">
            {analysis.groups.map((group) => {
              const selectedId = selectedPrimaryByGroup[group.key] ?? group.recommendedPrimaryId;
              const fieldLabel = getFieldLabel(group.field);
              const profileName = getProfileName(group.profileId);

              return (
                <fieldset
                  key={group.key}
                  className="sf-dedup-group"
                  aria-label={`${fieldLabel} in ${profileName}`}
                >
                  <legend className="sf-dedup-group-legend">
                    <span className="sf-dedup-field-name">{fieldLabel}</span>
                    <span className="sf-dedup-profile-badge">{profileName}</span>
                    <span className="sf-dedup-group-count">
                      {group.entries.length} entries
                    </span>
                  </legend>

                  <div className="sf-dedup-options" role="radiogroup" aria-label={`Primary entry for ${fieldLabel}`}>
                    {group.entries.map((entry) => {
                      const isRecommended = entry.id === group.recommendedPrimaryId;
                      const isSelected = entry.id === selectedId;
                      const radioId = `dedup-${group.key}-${entry.id}`;

                      return (
                        <label
                          key={entry.id}
                          htmlFor={radioId}
                          className={`sf-dedup-option ${isSelected ? 'sf-dedup-option-selected' : ''}`}
                        >
                          <input
                            id={radioId}
                            type="radio"
                            name={`dedup-group-${group.key}`}
                            value={entry.id}
                            checked={isSelected}
                            disabled={isMerging}
                            onChange={() => handleSelectPrimary(group.key, entry.id)}
                          />
                          <div className="sf-dedup-option-body">
                            <div className="sf-dedup-option-top">
                              <span className="sf-dedup-value">{entry.value}</span>
                              {isRecommended && (
                                <span className="sf-dedup-recommended-badge">Recommended</span>
                              )}
                            </div>
                            <div className="sf-dedup-option-meta">
                              {entry.label && (
                                <span className="sf-dedup-label">Label: {entry.label}</span>
                              )}
                              <span>Used {entry.usageCount}×</span>
                              <span>Last used: {formatLastUsed(entry.lastUsedAt)}</span>
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              );
            })}
          </div>
        )}

        <div className="sf-confirm-actions sf-dedup-actions">
          <button
            type="button"
            className="sf-btn sf-btn-secondary"
            onClick={onClose}
            disabled={isMerging}
          >
            Close
          </button>
          {analysis.totalDuplicateGroups > 0 && (
            <button
              type="button"
              className="sf-btn sf-btn-primary"
              onClick={() => setShowConfirm(true)}
              disabled={isMerging}
            >
              {isMerging ? 'Merging...' : 'Merge Selected'}
            </button>
          )}
        </div>
      </div>

      {showConfirm && (
        <ConfirmDialog
          title="Confirm Duplicate Merge"
          message={`Resolve ${analysis.totalDuplicateGroups} duplicate group${analysis.totalDuplicateGroups === 1 ? '' : 's'}? This will remove ${analysis.totalRedundantEntries} redundant entr${analysis.totalRedundantEntries === 1 ? 'y' : 'ies'} and keep ${analysis.totalDuplicateGroups} primary entr${analysis.totalDuplicateGroups === 1 ? 'y' : 'ies'}.`}
          confirmLabel="Confirm Merge"
          cancelLabel="Cancel"
          variant="danger"
          onConfirm={handleConfirmMerge}
          onCancel={() => setShowConfirm(false)}
        />
      )}
    </div>
  );
};
