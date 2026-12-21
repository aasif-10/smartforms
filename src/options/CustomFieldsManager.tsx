import React, { useEffect, useState } from 'react';
import type { CustomFieldDefinition, ExtensionResponse, FieldCategory } from '../shared/types';

const CATEGORIES: Array<{ value: FieldCategory; label: string }> = [
  { value: 'personal', label: 'Personal' },
  { value: 'contact', label: 'Contact' },
  { value: 'education', label: 'Education' },
  { value: 'identification', label: 'Identification' },
  { value: 'address', label: 'Address' },
  { value: 'professional', label: 'Professional' },
  { value: 'other', label: 'Other' },
];

function sendMessage<T>(type: string, payload?: unknown): Promise<ExtensionResponse<T>> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type, payload }, (response: ExtensionResponse<T>) => {
      if (chrome.runtime.lastError) {
        resolve({ success: false, error: chrome.runtime.lastError.message });
      } else {
        resolve(response ?? { success: false, error: 'No response' });
      }
    });
  });
}

export const CustomFieldsManager: React.FC = () => {
  const [fields, setFields] = useState<CustomFieldDefinition[]>([]);
  const [label, setLabel] = useState('');
  const [aliasesInput, setAliasesInput] = useState('');
  const [category, setCategory] = useState<FieldCategory>('other');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadFields = async () => {
    setLoading(true);
    const res = await sendMessage<CustomFieldDefinition[]>('GET_CUSTOM_FIELDS');
    if (res.success && Array.isArray(res.data)) {
      setFields(res.data);
    }
    setLoading(false);
  };

  useEffect(() => {
    void loadFields();
  }, []);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      setError('Please enter a field label.');
      return;
    }

    const aliases = aliasesInput
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean);

    const slug = trimmedLabel
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');

    const res = await sendMessage<CustomFieldDefinition>('SAVE_CUSTOM_FIELD', {
      field: {
        key: `custom_${slug}`,
        label: trimmedLabel,
        aliases,
        category,
        createdAt: Date.now(),
      },
    });

    if (!res.success) {
      setError(res.error ?? 'Failed to save custom field.');
      return;
    }

    setLabel('');
    setAliasesInput('');
    setCategory('other');
    await loadFields();
  };

  const handleDelete = async (key: string) => {
    setError(null);
    const res = await sendMessage<void>('DELETE_CUSTOM_FIELD', { key });
    if (!res.success) {
      setError(res.error ?? 'Failed to delete custom field.');
      return;
    }
    await loadFields();
  };

  return (
    <section className="sf-options-section">
      <h2 className="sf-section-heading">Custom Fields</h2>
      <p className="sf-options-subtitle">
        Define extra non-sensitive form field types and aliases for automatic classification.
      </p>

      {error && (
        <div className="sf-error-banner" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
            ✕
          </button>
        </div>
      )}

      <form className="sf-form" onSubmit={(e) => void handleAdd(e)}>
        <div className="sf-form-group">
          <label className="sf-form-label" htmlFor="sf-custom-field-label">
            Field label
          </label>
          <input
            id="sf-custom-field-label"
            type="text"
            className="sf-input"
            placeholder="e.g. GitHub Profile"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>

        <div className="sf-form-group">
          <label className="sf-form-label" htmlFor="sf-custom-field-aliases">
            Aliases (comma-separated)
          </label>
          <input
            id="sf-custom-field-aliases"
            type="text"
            className="sf-input"
            placeholder="e.g. github url, github handle"
            value={aliasesInput}
            onChange={(e) => setAliasesInput(e.target.value)}
          />
        </div>

        <div className="sf-form-group">
          <label className="sf-form-label" htmlFor="sf-custom-field-category">
            Category
          </label>
          <select
            id="sf-custom-field-category"
            className="sf-form-select"
            value={category}
            onChange={(e) => setCategory(e.target.value as FieldCategory)}
          >
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>

        <button type="submit" className="sf-btn sf-btn-primary">
          Add custom field
        </button>
      </form>

      <div className="sf-custom-fields-list" style={{ marginTop: '16px' }}>
        {loading ? (
          <p>Loading custom fields...</p>
        ) : fields.length === 0 ? (
          <p>No custom fields defined yet.</p>
        ) : (
          fields.map((field) => (
            <div
              key={field.key}
              className="sf-mapping-item"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                padding: '10px 0',
                borderBottom: '1px solid rgba(128,128,128,0.2)',
              }}
            >
              <div>
                <strong>{field.label}</strong>{' '}
                <span>({field.category})</span>
                {field.aliases.length > 0 && (
                  <div style={{ fontSize: '12px', opacity: 0.8 }}>
                    Aliases: {field.aliases.join(', ')}
                  </div>
                )}
              </div>
              <button
                type="button"
                className="sf-btn sf-btn-danger sf-btn-small"
                onClick={() => void handleDelete(field.key)}
                aria-label={`Delete ${field.label}`}
              >
                Delete
              </button>
            </div>
          ))
        )}
      </div>
    </section>
  );
};
