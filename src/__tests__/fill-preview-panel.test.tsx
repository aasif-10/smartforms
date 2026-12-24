import { describe, it, expect, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FillPreviewPanel } from '../popup/components/FillPreviewPanel';
import type { FillPreviewResult } from '../shared/types';

const mockPreview: FillPreviewResult = {
  previewId: 'preview-1',
  excludedCount: 1,
  fields: [
    {
      elementId: 'preview-1:0',
      index: 0,
      label: 'Full Name',
      semanticField: 'full_name',
      confidence: 0.95,
      source: 'exact',
      selectedValueId: 'n1',
      availableValues: [{ id: 'n1', value: 'Jane Doe', label: 'Personal' }],
    },
    {
      elementId: 'preview-1:1',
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
      filledIds: ['preview-1:1'],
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
    expect(screen.getByText(/3 detected · 2 matched · 2 selected · 1 excluded/i)).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Form-Fill Preview' })).toBeInTheDocument();

    // Deselect Full Name
    fireEvent.click(screen.getByLabelText('Select Full Name'));
    expect(screen.getByText('1 of 2 to fill')).toBeInTheDocument();

    // Override Email value
    fireEvent.change(screen.getByLabelText('Value for Email'), { target: { value: 'e2' } });

    // Apply Selected
    fireEvent.click(screen.getByRole('button', { name: 'Apply Selected' }));

    await waitFor(() => {
      expect(onApplySelected).toHaveBeenCalledWith({
        previewId: 'preview-1',
        selections: [{ elementId: 'preview-1:1', valueId: 'e2' }],
      });
    });
    expect(screen.getByRole('status')).toHaveTextContent('Filled 1 field.');
  });

  it('selects and deselects all fields', async () => {
    const onApplySelected = vi.fn();
    render(
      <FillPreviewPanel
        onLoadPreview={vi.fn().mockResolvedValue(mockPreview)}
        onApplySelected={onApplySelected}
        onClose={vi.fn()}
      />,
    );

    await screen.findByLabelText('Select Full Name');
    fireEvent.click(screen.getByRole('button', { name: 'Deselect All' }));
    expect(screen.getByText('0 of 2 to fill')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply Selected' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Select All' }));
    expect(screen.getByText('2 of 2 to fill')).toBeInTheDocument();
  });

  it('shows loading and closes when cancelled', async () => {
    let resolvePreview: (result: FillPreviewResult) => void = () => {};
    const onLoadPreview = vi.fn(
      () => new Promise<FillPreviewResult>((resolve) => {
        resolvePreview = resolve;
      }),
    );
    const onClose = vi.fn();
    const { unmount } = render(
      <FillPreviewPanel
        onLoadPreview={onLoadPreview}
        onApplySelected={vi.fn()}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole('status', { name: 'Loading form preview' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close form-fill preview' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
    resolvePreview(mockPreview);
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

  it('rejects invalid preview data and reports partial application', async () => {
    const invalidPreview = {
      ...mockPreview,
      fields: [mockPreview.fields[0], mockPreview.fields[0]],
    };
    const { rerender } = render(
      <FillPreviewPanel
        onLoadPreview={vi.fn().mockResolvedValue(invalidPreview)}
        onApplySelected={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('invalid preview');

    rerender(
      <FillPreviewPanel
        onLoadPreview={vi.fn().mockResolvedValue(mockPreview)}
        onApplySelected={vi.fn().mockResolvedValue({
          count: 1,
          filledIds: ['preview-1:0'],
          skippedIds: ['preview-1:1'],
        })}
        onClose={vi.fn()}
      />,
    );

    await screen.findByLabelText('Select Full Name');
    fireEvent.click(screen.getByRole('button', { name: 'Apply Selected' }));
    expect(await screen.findByRole('status')).toHaveTextContent('1 skipped');
  });

  it('shows a locked-vault message on preview failure', async () => {
    render(
      <FillPreviewPanel
        onLoadPreview={vi.fn().mockRejectedValue(new Error('Vault is locked.'))}
        onApplySelected={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Unlock it before previewing');
  });

  it('shows an application failure without reporting success', async () => {
    render(
      <FillPreviewPanel
        onLoadPreview={vi.fn().mockResolvedValue(mockPreview)}
        onApplySelected={vi.fn().mockRejectedValue(new Error('Page changed'))}
        onClose={vi.fn()}
      />,
    );

    await screen.findByLabelText('Select Full Name');
    fireEvent.click(screen.getByRole('button', { name: 'Apply Selected' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Page changed');
    expect(screen.queryByText(/Filled \d+ fields?/)).not.toBeInTheDocument();
  });
});
