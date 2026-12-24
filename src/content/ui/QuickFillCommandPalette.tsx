import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DEFAULT_PROFILE_ID, type Profile, type SavedValue } from '../../shared/types';
import { searchQuickFillValues } from '../../shared/utils/quick-fill-search';
import { getShadowContainer, removeFromShadow } from './shadow-container';

export interface QuickFillCommandPaletteProps {
  profiles: Profile[];
  activeProfileId: string;
  hasTargetField: boolean;
  onLoadValues: (profileId: string) => Promise<SavedValue[]>;
  onSelectValue: (savedValue: SavedValue, profileId: string) => Promise<void>;
  onFillEntireForm: (profileId: string) => Promise<number>;
  onClose: () => void;
}

export const QuickFillCommandPalette: React.FC<QuickFillCommandPaletteProps> = ({
  profiles,
  activeProfileId,
  hasTargetField,
  onLoadValues,
  onSelectValue,
  onFillEntireForm,
  onClose,
}) => {
  const [selectedProfileId, setSelectedProfileId] = useState(
    activeProfileId || DEFAULT_PROFILE_ID,
  );
  const [query, setQuery] = useState('');
  const [values, setValues] = useState<SavedValue[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isVaultLocked, setIsVaultLocked] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError(null);
    setIsVaultLocked(false);

    onLoadValues(selectedProfileId)
      .then((loaded) => {
        if (!mounted) return;
        setValues(loaded);
        setActiveIndex(0);
      })
      .catch((err) => {
        if (!mounted) return;
        const msg = err instanceof Error ? err.message : 'Failed to load saved values.';
        if (msg.toLowerCase().includes('vault is locked')) {
          setIsVaultLocked(true);
        } else {
          setError(msg);
        }
        setValues([]);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [selectedProfileId, onLoadValues]);

  const results = useMemo(() => searchQuickFillValues(values, query), [values, query]);

  useEffect(() => {
    if (activeIndex >= results.length) {
      setActiveIndex(Math.max(0, results.length - 1));
    }
  }, [results.length, activeIndex]);

  const handleSelectActive = async () => {
    if (results.length === 0) return;
    const item = results[activeIndex] ?? results[0];
    if (!item) return;

    if (hasTargetField) {
      await onSelectValue(item.savedValue, selectedProfileId);
      onClose();
    } else {
      const count = await onFillEntireForm(selectedProfileId);
      setStatusMessage(
        count > 0
          ? `Filled ${count} field${count === 1 ? '' : 's'}.`
          : 'No eligible empty fields found.',
      );
      onClose();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();

    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length > 0) {
        setActiveIndex((prev) => (prev + 1) % results.length);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length > 0) {
        setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
      }
      return;
    }

    if (e.key === 'Enter' && !(e.target instanceof HTMLSelectElement)) {
      e.preventDefault();
      void handleSelectActive();
    }
  };

  const activeOptionId =
    results[activeIndex] ? `sf-qf-option-${results[activeIndex].savedValue.id}` : undefined;

  return (
    <div
      className="sf-qf-backdrop"
      onClick={onClose}
      onKeyDown={handleKeyDown}
      role="dialog"
      aria-modal="true"
      aria-label="Quick-Fill Command Palette"
    >
      <div className="sf-qf-palette" onClick={(e) => e.stopPropagation()}>
        <div className="sf-qf-header">
          <input
            ref={inputRef}
            type="text"
            className="sf-qf-search"
            placeholder={
              hasTargetField
                ? 'Search saved values to fill focused field...'
                : 'Search saved values or press Enter to fill form...'
            }
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            role="combobox"
            aria-expanded={!loading && !isVaultLocked && !error}
            aria-controls="sf-qf-listbox"
            aria-activedescendant={activeOptionId}
            aria-label="Search saved values"
          />

          {profiles.length > 0 && (
            <select
              className="sf-qf-profile-select"
              value={selectedProfileId}
              onChange={(e) => setSelectedProfileId(e.target.value)}
              aria-label="Active profile"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </div>

        {statusMessage && (
          <div className="sf-qf-status" role="status">
            {statusMessage}
          </div>
        )}

        {loading ? (
          <div className="sf-qf-empty" role="status">
            Loading saved values...
          </div>
        ) : isVaultLocked ? (
          <div className="sf-qf-empty" role="alert">
            Security Vault is locked. Unlock it from the extension popup to use Quick-Fill.
          </div>
        ) : error ? (
          <div className="sf-qf-empty sf-qf-error" role="alert">
            {error}
          </div>
        ) : results.length === 0 ? (
          <div className="sf-qf-empty" role="status">
            {query.trim()
              ? `No saved values match "${query}"`
              : 'No saved values in this profile.'}
          </div>
        ) : (
          <ul
            id="sf-qf-listbox"
            className="sf-qf-list"
            role="listbox"
            aria-label="Saved values"
          >
            {results.map((item, idx) => {
              const isSelected = idx === activeIndex;
              const optionId = `sf-qf-option-${item.savedValue.id}`;
              return (
                <li
                  key={item.savedValue.id}
                  id={optionId}
                  role="option"
                  aria-selected={isSelected}
                  className={`sf-qf-option ${isSelected ? 'sf-qf-option-active' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    setActiveIndex(idx);
                    void (async () => {
                      if (hasTargetField) {
                        await onSelectValue(item.savedValue, selectedProfileId);
                      } else {
                        await onFillEntireForm(selectedProfileId);
                      }
                      onClose();
                    })();
                  }}
                >
                  <div className="sf-qf-option-main">
                    <span className="sf-qf-option-value">{item.savedValue.value}</span>
                    {item.savedValue.label && (
                      <span className="sf-qf-option-label">{item.savedValue.label}</span>
                    )}
                  </div>
                  <span className="sf-qf-option-field">{item.fieldLabel}</span>
                </li>
              );
            })}
          </ul>
        )}

        <div className="sf-qf-footer">
          <span>↑↓ Navigate</span>
          <span>↵ {hasTargetField ? 'Fill Field' : 'Fill Form'}</span>
          <span>Esc Close</span>
          {!hasTargetField && (
            <button
              type="button"
              className="sf-qf-fill-all-btn"
              onClick={() => {
                void onFillEntireForm(selectedProfileId).then(() => onClose());
              }}
            >
              Fill Entire Form
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

// ─── Shadow DOM Mount Helpers ────────────────────────────────────────

let paletteHost: HTMLElement | null = null;
let paletteRoot: Root | null = null;

export function mountQuickFillPalette(
  props: Omit<QuickFillCommandPaletteProps, 'onClose'> & { onClose: () => void },
): void {
  unmountQuickFillPalette();
  const shadow = getShadowContainer();
  paletteHost = document.createElement('div');
  paletteHost.style.pointerEvents = 'auto';
  shadow.appendChild(paletteHost);

  const style = document.createElement('style');
  style.textContent = PALETTE_SHADOW_STYLES;
  paletteHost.appendChild(style);

  const mountPoint = document.createElement('div');
  paletteHost.appendChild(mountPoint);

  paletteRoot = createRoot(mountPoint);
  paletteRoot.render(<QuickFillCommandPalette {...props} />);
}

export function unmountQuickFillPalette(): void {
  if (paletteRoot) {
    paletteRoot.unmount();
    paletteRoot = null;
  }
  if (paletteHost) {
    removeFromShadow(paletteHost);
    paletteHost = null;
  }
}

const PALETTE_SHADOW_STYLES = `
  .sf-qf-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(9, 9, 11, 0.45);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 14vh;
    z-index: 2147483647;
    font-family: -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', Roboto, sans-serif;
  }
  .sf-qf-palette {
    width: 92%;
    max-width: 520px;
    background: #ffffff;
    color: #09090b;
    border: 1px solid #e4e4e7;
    border-radius: 12px;
    box-shadow: 0 20px 40px rgba(0, 0, 0, 0.2);
    overflow: hidden;
  }
  .sf-qf-header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    border-bottom: 1px solid #e4e4e7;
  }
  .sf-qf-search {
    flex: 1;
    border: none;
    outline: none;
    font-size: 14px;
    background: transparent;
    color: #09090b;
  }
  .sf-qf-profile-select {
    font-size: 12px;
    padding: 4px 8px;
    border: 1px solid #e4e4e7;
    border-radius: 6px;
    background: #f5f5f7;
    color: #09090b;
  }
  .sf-qf-list {
    list-style: none;
    margin: 0;
    padding: 6px;
    max-height: 280px;
    overflow-y: auto;
  }
  .sf-qf-option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 8px;
    cursor: pointer;
    font-size: 13px;
  }
  .sf-qf-option-active {
    background: #f4f4f5;
  }
  .sf-qf-option-main {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .sf-qf-option-value {
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sf-qf-option-label {
    font-size: 11px;
    padding: 1px 6px;
    border-radius: 999px;
    background: #e4e4e7;
    color: #3f3f46;
  }
  .sf-qf-option-field {
    font-size: 11px;
    color: #71717a;
    flex-shrink: 0;
  }
  .sf-qf-empty {
    padding: 20px 14px;
    text-align: center;
    font-size: 13px;
    color: #71717a;
  }
  .sf-qf-error {
    color: #dc2626;
  }
  .sf-qf-footer {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    border-top: 1px solid #e4e4e7;
    background: #fafafa;
    font-size: 11px;
    color: #71717a;
  }
  .sf-qf-fill-all-btn {
    margin-left: auto;
    font-size: 11px;
    font-weight: 600;
    padding: 4px 8px;
    border-radius: 6px;
    border: 1px solid #e4e4e7;
    background: #09090b;
    color: #ffffff;
    cursor: pointer;
  }
`;
