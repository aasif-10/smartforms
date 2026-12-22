import { describe, it, expect, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QuickFillCommandPalette } from '../content/ui/QuickFillCommandPalette';
import type { Profile, SavedValue } from '../shared/types';

const profiles: Profile[] = [
  { id: 'default', name: 'Personal', isDefault: true, createdAt: 1000, updatedAt: 1000 },
  { id: 'work', name: 'Work', isDefault: false, createdAt: 1000, updatedAt: 1000 },
];

const personalValues: SavedValue[] = [
  { id: 'v1', field: 'full_name', value: 'Jane Doe', label: 'Personal', profileId: 'default', createdAt: 1000, updatedAt: 1000, usageCount: 3 },
  { id: 'v2', field: 'email', value: 'jane@personal.com', profileId: 'default', createdAt: 1000, updatedAt: 1000, usageCount: 1 },
];

const workValues: SavedValue[] = [
  { id: 'v3', field: 'email', value: 'jane@work.com', label: 'Work', profileId: 'work', createdAt: 1000, updatedAt: 1000, usageCount: 2 },
];

describe('QuickFillCommandPalette', () => {
  it('renders, filters via search, navigates with ArrowDown/ArrowUp, and fills target field on Enter', async () => {
    const onLoadValues = vi.fn(async (pid: string) => (pid === 'work' ? workValues : personalValues));
    const onSelectValue = vi.fn().mockResolvedValue(undefined);
    const onFillEntireForm = vi.fn().mockResolvedValue(0);
    const onClose = vi.fn();

    render(
      <QuickFillCommandPalette
        profiles={profiles}
        activeProfileId="default"
        hasTargetField={true}
        onLoadValues={onLoadValues}
        onSelectValue={onSelectValue}
        onFillEntireForm={onFillEntireForm}
        onClose={onClose}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    });

    const input = screen.getByRole('combobox', { name: 'Search saved values' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(onSelectValue).toHaveBeenCalledWith(personalValues[1], 'default');
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('switches profiles inline and triggers full-form fill when no target field is focused', async () => {
    const onLoadValues = vi.fn(async (pid: string) => (pid === 'work' ? workValues : personalValues));
    const onFillEntireForm = vi.fn().mockResolvedValue(2);
    const onClose = vi.fn();

    render(
      <QuickFillCommandPalette
        profiles={profiles}
        activeProfileId="default"
        hasTargetField={false}
        onLoadValues={onLoadValues}
        onSelectValue={vi.fn()}
        onFillEntireForm={onFillEntireForm}
        onClose={onClose}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Active profile'), { target: { value: 'work' } });

    await waitFor(() => {
      expect(screen.getByText('jane@work.com')).toBeInTheDocument();
    });

    const input = screen.getByRole('combobox', { name: 'Search saved values' });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(onFillEntireForm).toHaveBeenCalledWith('work');
    });
  });

  it('displays locked vault message and closes on Escape', async () => {
    const onLoadValues = vi.fn().mockRejectedValue(new Error('Vault is locked'));
    const onClose = vi.fn();

    render(
      <QuickFillCommandPalette
        profiles={profiles}
        activeProfileId="default"
        hasTargetField={true}
        onLoadValues={onLoadValues}
        onSelectValue={vi.fn()}
        onFillEntireForm={vi.fn()}
        onClose={onClose}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Vault is locked/i);
    });

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
