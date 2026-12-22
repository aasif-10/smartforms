import { describe, it, expect, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FillPreviewPanel } from '../popup/components/FillPreviewPanel';
import type { FillPreviewResult } from '../shared/types';

const mockPreview: FillPreviewResult = {
  excludedCount: 1,
  fields: [
    {
      elementId: 'sf-preview-0',
      index: 0,
      label: 'Full Name',
      semanticField: 'full_name',
      confidence: 0.95,
      source: 'exact',
      selectedValueId: 'n1',
      availableValues: [{ id: 'n1', value: 'Jane Doe', label: 'Personal' }],
    },
    {
      elementId: 'sf-preview-1',
      index: 1,
      label: 'Email',
      semanticField: 'email',
      confidence: 0.72,
      source: 'alias',
      selectedValueId: 'e1',
      availableValues: [
        { id: 'e1', value: 'jane@example.com' },
        { id: 'e2', value: 'work@example.com', label: 'Work' },
      ],
    },
  ],
};

describe('FillPreviewPanel', () => {
  it('renders preview fields, confidence badges, allows toggling and overriding values, and applies selected', async () => {
    const onLoadPreview = vi.fn().mockResolvedValue(mockPreview);
    const onApplySelected = vi.fn().mockResolvedValue({
      count: 1,
      filledIds: ['sf-preview-1'],
      skippedIds: [],
    });
    const onClose = vi.fn();

    render(
      <FillPreviewPanel
        onLoadPreview={onLoadPreview}
        onApplySelected={onApplySelected}
        onClose={onClose}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Select Full Name')).toBeInTheDocument();
    });

    expect(screen.getByText('High (95%)')).toBeInTheDocument();
    expect(screen.getByText('Medium (72%)')).toBeInTheDocument();
    expect(screen.getByText(/2 matches · 2 selected · 1 excluded/i)).toBeInTheDocument();

    // Deselect Full Name
    fireEvent.click(screen.getByLabelText('Select Full Name'));
    expect(screen.getByText('1 of 2 to fill')).toBeInTheDocument();

    // Override Email value
    fireEvent.change(screen.getByLabelText('Value for Email'), { target: { value: 'e2' } });

    // Apply Selected
    fireEvent.click(screen.getByRole('button', { name: 'Apply Selected' }));

    await waitFor(() => {
      expect(onApplySelected).toHaveBeenCalledWith([
        { elementId: 'sf-preview-1', valueId: 'e2' },
      ]);
    });
    expect(screen.getByRole('status')).toHaveTextContent('Filled 1 field.');
  });

  it('renders empty state when no matching fields are found', async () => {
    const onLoadPreview = vi.fn().mockResolvedValue({ fields: [], excludedCount: 2 });

    render(
      <FillPreviewPanel
        onLoadPreview={onLoadPreview}
        onApplySelected={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('No matching fields found')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Apply Selected' })).not.toBeInTheDocument();
  });

  it('renders error state on preview failure and closes on Escape', async () => {
    const onLoadPreview = vi.fn().mockRejectedValue(new Error('Content script unavailable'));
    const onClose = vi.fn();

    render(
      <FillPreviewPanel
        onLoadPreview={onLoadPreview}
        onApplySelected={vi.fn()}
        onClose={onClose}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Content script unavailable');
    });

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
