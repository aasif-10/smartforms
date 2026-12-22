import { describe, it, expect, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DeduplicateModal } from '../popup/components/DeduplicateModal';
import type { Profile, SavedValue } from '../shared/types';

const profiles: Profile[] = [
  { id: 'default', name: 'Personal', isDefault: true, createdAt: 1000, updatedAt: 1000 },
];

const duplicateValues: SavedValue[] = [
  {
    id: 'v1',
    field: 'full_name',
    value: '  John   Smith ',
    label: 'Home',
    profileId: 'default',
    createdAt: 1000,
    updatedAt: 1000,
    usageCount: 2,
  },
  {
    id: 'v2',
    field: 'full_name',
    value: 'john smith',
    label: 'Work',
    profileId: 'default',
    createdAt: 1000,
    updatedAt: 1000,
    usageCount: 5,
  },
];

describe('DeduplicateModal', () => {
  it('renders duplicate groups, selects recommended primary, and allows changing selection', async () => {
    const onMerge = vi.fn().mockResolvedValue({ success: true, removedCount: 1, preservedCount: 1 });
    const onClose = vi.fn();

    render(
      <DeduplicateModal
        values={duplicateValues}
        profiles={profiles}
        onMerge={onMerge}
        onClose={onClose}
      />,
    );

    expect(screen.getByText('Duplicate Saved Values')).toBeInTheDocument();
    expect(screen.getByText(/1 duplicate group/i)).toBeInTheDocument();

    const radioV2 = screen.getByDisplayValue('v2') as HTMLInputElement;
    const radioV1 = screen.getByDisplayValue('v1') as HTMLInputElement;
    expect(radioV2.checked).toBe(true);

    fireEvent.click(radioV1);
    expect(radioV1.checked).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Merge Selected' }));
    expect(screen.getByText('Confirm Duplicate Merge')).toBeInTheDocument();
    expect(screen.getByText(/remove 1 redundant entry/i)).toBeInTheDocument();

    // Cancel does not delete
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onMerge).not.toHaveBeenCalled();

    // Confirm triggers merge with user-selected primary
    fireEvent.click(screen.getByRole('button', { name: 'Merge Selected' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Merge' }));

    await waitFor(() => {
      expect(onMerge).toHaveBeenCalledWith([{ primaryId: 'v1', removeIds: ['v2'] }]);
    });
    expect(screen.getByRole('status')).toHaveTextContent(/Merged 1 duplicate group/i);
  });

  it('shows empty state without cleanup controls when no duplicates exist', () => {
    render(
      <DeduplicateModal
        values={[duplicateValues[0]]}
        profiles={profiles}
        onMerge={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText('No duplicates found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Merge Selected' })).not.toBeInTheDocument();
  });

  it('displays error banner on merge failure and closes on Escape', async () => {
    const onMerge = vi.fn().mockResolvedValue({
      success: false,
      removedCount: 0,
      preservedCount: 0,
      error: 'Vault is locked',
    });
    const onClose = vi.fn();

    render(
      <DeduplicateModal
        values={duplicateValues}
        profiles={profiles}
        onMerge={onMerge}
        onClose={onClose}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Merge Selected' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Merge' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Vault is locked');
    });

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
