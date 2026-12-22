import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ExportData } from '../shared/types';
import { EXPORT_VERSION } from '../shared/types';
import {
  decryptExportData,
  encryptExportData,
  isEncryptedExportData,
} from '../shared/storage/crypto-vault';
import { ImportExport } from '../popup/components/ImportExport';

const sampleBackup: ExportData = {
  version: EXPORT_VERSION,
  exportedAt: 1_700_000_000_000,
  values: [
    { field: 'full_name', value: 'Ada Lovelace' },
    { field: 'email', value: 'ada@example.com' },
  ],
};

function makeJsonFile(data: unknown, name: string): File {
  const json = JSON.stringify(data);
  const file = new File([json], name, { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: async () => json });
  return file;
}

describe('Encrypted backup export & import', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('round-trips ExportData through encryptExportData and decryptExportData', async () => {
    const encrypted = await encryptExportData(sampleBackup, 'correct-horse-battery');
    expect(isEncryptedExportData(encrypted)).toBe(true);
    expect(encrypted.encrypted).toBe(true);
    expect(JSON.stringify(encrypted)).not.toContain('ada@example.com');

    const decrypted = await decryptExportData(encrypted, 'correct-horse-battery');
    expect(decrypted).toEqual(sampleBackup);
  });

  it('rejects wrong passphrase and short export passphrases', async () => {
    await expect(encryptExportData(sampleBackup, 'ab')).rejects.toThrow(/at least 4/i);

    const encrypted = await encryptExportData(sampleBackup, 'secret-pass');
    await expect(decryptExportData(encrypted, 'wrong-pass')).rejects.toThrow();
  });

  it('shows plaintext warning when vault lock is enabled and encryption is off', () => {
    render(
      <ImportExport
        onExport={vi.fn(async () => sampleBackup)}
        onImport={vi.fn(async () => ({ imported: 0, skipped: 0 }))}
        onClearAll={vi.fn(async () => true)}
        vaultLockEnabled={true}
      />,
    );

    expect(screen.getByText(/Warning: Vault lock is enabled/i)).toBeTruthy();

    fireEvent.click(screen.getByLabelText(/Encrypt backup with passphrase/i));
    expect(screen.queryByText(/Warning: Vault lock is enabled/i)).toBeNull();
    expect(screen.getByLabelText(/Export passphrase/i)).toBeTruthy();
  });

  it('prompts for passphrase when importing an encrypted backup and blocks mutation on wrong passphrase', async () => {
    const encrypted = await encryptExportData(sampleBackup, 'my-secret-pass');
    const onImport = vi.fn(async () => ({ imported: 2, skipped: 0 }));

    render(
      <ImportExport
        onExport={vi.fn(async () => sampleBackup)}
        onImport={onImport}
        onClearAll={vi.fn(async () => true)}
      />,
    );

    const fileInput = screen.getByLabelText(/Import data file/i);
    const file = makeJsonFile(encrypted, 'backup-enc.json');
    fireEvent.change(fileInput, { target: { files: [file] } });

    const passInput = await screen.findByLabelText(/Import backup passphrase/i);

    // Wrong passphrase
    fireEvent.change(passInput, { target: { value: 'wrong-pass' } });
    fireEvent.click(screen.getByRole('button', { name: /Decrypt & import/i }));

    expect(await screen.findByText(/Incorrect passphrase/i)).toBeTruthy();
    expect(onImport).not.toHaveBeenCalled();

    // Correct passphrase
    fireEvent.change(passInput, { target: { value: 'my-secret-pass' } });
    fireEvent.click(screen.getByRole('button', { name: /Decrypt & import/i }));

    await waitFor(() => {
      expect(onImport).toHaveBeenCalledWith(sampleBackup, 'merge');
      expect(screen.getByText(/Imported 2 values/i)).toBeTruthy();
    });
  });

  it('continues importing plaintext v1 backups without a passphrase prompt', async () => {
    const onImport = vi.fn(async () => ({ imported: 2, skipped: 0 }));

    render(
      <ImportExport
        onExport={vi.fn(async () => sampleBackup)}
        onImport={onImport}
        onClearAll={vi.fn(async () => true)}
      />,
    );

    const fileInput = screen.getByLabelText(/Import data file/i);
    const file = makeJsonFile(sampleBackup, 'backup-v1.json');
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(onImport).toHaveBeenCalledWith(sampleBackup, 'merge');
      expect(screen.getByText(/Imported 2 values/i)).toBeTruthy();
    });
  });
});
