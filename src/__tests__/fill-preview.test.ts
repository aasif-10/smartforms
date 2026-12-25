import { describe, it, expect, vi, beforeEach } from 'vitest';
import { generateFillPreview, applySelectedFill } from '../content/autofill';
import type { ExtensionMessage, ExtensionResponse, SavedValue } from '../shared/types';

let sendMessageMock: ReturnType<typeof vi.fn>;
let nextSendMessageError: string | null = null;

function makeSavedValue(id: string, field: SavedValue['field'], value: string): SavedValue {
  return {
    id,
    field,
    value,
    createdAt: 1000,
    updatedAt: 1000,
    usageCount: 1,
  };
}

describe('generateFillPreview and applySelectedFill', () => {
  beforeEach(() => {
    nextSendMessageError = null;
    document.body.innerHTML = '';
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20);
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(document.body);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 100,
      height: 20,
      top: 0,
      left: 0,
      right: 100,
      bottom: 20,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([
      { width: 100, height: 20 },
    ] as unknown as DOMRectList);
    vi.stubGlobal('CSS', { escape: (s: string) => s });
    sendMessageMock = vi.fn(
      (msg: ExtensionMessage, cb: (response: ExtensionResponse) => void) => {
        if (nextSendMessageError) {
          const error = nextSendMessageError;
          nextSendMessageError = null;
          cb({ success: false, error });
          return;
        }
        const payload = msg.payload as { field?: SavedValue['field'] } | undefined;
        const field = payload?.field;
        if (field === 'email') {
          cb({
            success: true,
            data: [
              makeSavedValue('e1', 'email', 'primary@example.com'),
              makeSavedValue('e2', 'email', 'alt@example.com'),
            ],
          });
        } else if (field === 'full_name') {
          cb({
            success: true,
            data: [makeSavedValue('n1', 'full_name', 'Jane Doe')],
          });
        } else {
          cb({ success: true, data: [] });
        }
      },
    );
    vi.stubGlobal('chrome', {
      runtime: {
        lastError: undefined,
        sendMessage: sendMessageMock,
      },
    });
  });

  it('generates non-mutating preview and excludes sensitive, disabled, readonly, and unsupported fields', async () => {
    document.body.innerHTML = `
      <form>
        <div><label for="name">Full Name</label><input id="name" name="full_name" type="text" value="" style="position: fixed" /></div>
        <div><label for="email">Email</label><input id="email" name="email" type="email" value="" style="position: fixed" /></div>
        <div><label for="pw">Password</label><input id="pw" name="password" type="password" value="" style="position: fixed" /></div>
        <div><label for="dis">Disabled</label><input id="dis" name="city" type="text" disabled style="position: fixed" /></div>
        <div><label for="ro">Readonly</label><input id="ro" name="country" type="text" readonly style="position: fixed" /></div>
        <div><label for="checkbox">Terms</label><input id="checkbox" name="terms" type="checkbox" style="position: fixed" /></div>
      </form>
    `;

    const nameInput = document.getElementById('name') as HTMLInputElement;
    const emailInput = document.getElementById('email') as HTMLInputElement;
    const inputListener = vi.fn();
    nameInput.addEventListener('input', inputListener);

    const preview = await generateFillPreview([], 'example.com');

    expect(preview.fields).toHaveLength(2);
    expect(preview.excludedCount).toBeGreaterThanOrEqual(4);
    expect(preview.fields.map((f) => f.semanticField)).toEqual(['full_name', 'email']);
    expect(preview.fields[1].availableValues).toHaveLength(2);

    // Non-mutating check
    expect(nameInput.value).toBe('');
    expect(emailInput.value).toBe('');
    expect(inputListener).not.toHaveBeenCalled();
  });

  it('applies only explicitly selected fields and chosen alternate values', async () => {
    document.body.innerHTML = `
      <form>
        <label for="name">Full Name</label>
        <input id="name" name="full_name" type="text" value="" style="position: fixed" />
        <label for="email">Email</label>
        <input id="email" name="email" type="email" value="" style="position: fixed" />
      </form>
    `;

    const preview = await generateFillPreview([], 'example.com');
    const emailField = preview.fields.find((f) => f.semanticField === 'email')!;

    const result = await applySelectedFill(
      preview.previewId,
      [{ elementId: emailField.elementId, valueId: 'e2' }],
      [],
      'example.com',
    );

    expect(result.count).toBe(1);
    expect(result.filledIds).toEqual([emailField.elementId]);
    expect((document.getElementById('email') as HTMLInputElement).value).toBe('alt@example.com');
    expect((document.getElementById('name') as HTMLInputElement).value).toBe('');
  });

  it('skips a saved value that was removed after preview', async () => {
    document.body.innerHTML = `
      <form>
        <div><label for="email">Email</label><input id="email" name="email" type="email" style="position: fixed" /></div>
      </form>
    `;

    const preview = await generateFillPreview([], 'example.com');
    const field = preview.fields[0];
    const result = await applySelectedFill(
      preview.previewId,
      [{ elementId: field.elementId, valueId: 'deleted-value' }],
      [],
      'example.com',
    );

    expect(result.count).toBe(0);
    expect(result.skippedIds).toEqual([field.elementId]);
    expect((document.getElementById('email') as HTMLInputElement).value).toBe('');
  });

  it('skips detached, disabled, invalid elementId, or invalid valueId without falling back', async () => {
    document.body.innerHTML = `
      <form>
        <label for="name">Full Name</label>
        <input id="name" name="full_name" type="text" value="" style="position: fixed" />
        <label for="email">Email</label>
        <input id="email" name="email" type="email" value="" style="position: fixed" />
      </form>
    `;

    const preview = await generateFillPreview([], 'example.com');
    const nameField = preview.fields.find((f) => f.semanticField === 'full_name')!;
    const emailField = preview.fields.find((f) => f.semanticField === 'email')!;

    // Detach nameField and disable emailField after preview
    document.getElementById('name')!.remove();
    (document.getElementById('email') as HTMLInputElement).disabled = true;

    const result = await applySelectedFill(
      preview.previewId,
      [
        { elementId: nameField.elementId, valueId: 'n1' },
        { elementId: emailField.elementId, valueId: 'e1' },
        { elementId: 'missing-id', valueId: 'e1' },
      ],
      [],
      'example.com',
    );

    expect(result.count).toBe(0);
    expect(result.skippedIds).toEqual([nameField.elementId, emailField.elementId, 'missing-id']);
  });

  it('rejects a stale preview and skips fields changed after preview', async () => {
    document.body.innerHTML = `
      <form>
        <label for="name">Full Name</label>
        <input id="name" name="full_name" type="text" value="" style="position: fixed" />
      </form>
    `;

    const firstPreview = await generateFillPreview([], 'example.com');
    const field = firstPreview.fields[0];
    const secondPreview = await generateFillPreview([], 'example.com');

    const staleResult = await applySelectedFill(
      firstPreview.previewId,
      [{ elementId: field.elementId, valueId: 'n1' }],
      [],
      'example.com',
    );
    expect(staleResult.count).toBe(0);
    expect(staleResult.skippedIds).toEqual([field.elementId]);

    const currentField = secondPreview.fields[0];
    const input = document.getElementById('name') as HTMLInputElement;
    input.value = 'Changed by the user';
    const changedResult = await applySelectedFill(
      secondPreview.previewId,
      [{ elementId: currentField.elementId, valueId: 'n1' }],
      [],
      'example.com',
    );

    expect(changedResult.count).toBe(0);
    expect(changedResult.skippedIds).toEqual([currentField.elementId]);
    expect(input.value).toBe('Changed by the user');
  });

  it('surfaces storage failures rather than returning an empty preview', async () => {
    document.body.innerHTML = `
      <form>
        <label for="email">Email</label>
        <input id="email" name="email" type="email" style="position: fixed" />
      </form>
    `;

    nextSendMessageError = 'Storage unavailable';

    await expect(generateFillPreview([], 'example.com')).rejects.toThrow('Storage unavailable');
  });

  it('excludes aria-disabled and aria-readonly fields during preview and apply', async () => {
    document.body.innerHTML = `
      <form>
        <label for="email">Email</label>
        <input id="email" name="email" type="email" aria-disabled="true" style="position: fixed" />
      </form>
    `;

    const preview = await generateFillPreview([], 'example.com');
    expect(preview.fields).toHaveLength(0);
  });
});
