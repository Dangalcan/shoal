import { describe, it, expect, vi, beforeEach } from 'vitest';
import { userEvent } from '@testing-library/user-event';
import { act, render, screen } from '@testing-library/react';
import { ManifestEditorModal } from '../../../features/manifests/ManifestEditorModal';
import { DiscardChangesModal } from '../../../features/manifests/DiscardChangesModal';
import { useManifestEditor } from '../../../features/manifests/useManifestEditor';
import type { Result } from '../../../types/result';

/** The editor with its dialog: nothing typed is lost, or stored twice. */

const save = vi.fn<() => Promise<Result<unknown>>>();

function Editor() {
  const editor = useManifestEditor({ save, onSaved: vi.fn() });
  return (
    <>
      <button onClick={editor.create}>New</button>
      <button
        onClick={() =>
          editor.useTemplate({
            name: 'nginx',
            content: 'kind: Pod',
          } as Parameters<typeof editor.useTemplate>[0])
        }
      >
        Template
      </button>
      <ManifestEditorModal editor={editor} />
      <DiscardChangesModal editor={editor} />
    </>
  );
}

const press = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));
const question = () =>
  screen.queryByRole('dialog', { name: 'Discard your changes?' });
const editor = () =>
  screen.queryByRole('dialog', { name: 'Create New Manifest' });

describe('the manifest editor', () => {
  beforeEach(() => {
    save.mockResolvedValue({ success: true, data: 1 });
    render(<Editor />);
  });

  it.each([
    ['Escape', () => userEvent.keyboard('{Escape}')],
    ['the X', () => press('Close modal')],
    [
      'a click outside',
      async () =>
        userEvent.click(document.querySelector('.base-modal-overlay')!),
    ],
  ])('asks before %s loses what was typed', async (_how, leave) => {
    await press('New');
    await userEvent.type(screen.getByLabelText('Name'), 'web');
    await leave();
    expect(question()).toBeInTheDocument();

    await press('Keep editing');
    expect(question()).toBeNull();
    expect(screen.getByLabelText('Name')).toHaveValue('web');

    await leave();
    await press('Discard');
    expect(question()).toBeNull();
    expect(editor()).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it('closes the question alone with Escape', async () => {
    await press('New');
    await userEvent.type(screen.getByLabelText('Name'), 'web');
    await userEvent.keyboard('{Escape}{Escape}');
    expect(question()).toBeNull();
    expect(editor()).toBeInTheDocument();
  });

  it.each(['New', 'Template'])(
    'closes at once when nothing was changed: %s',
    async (button) => {
      await press(button);
      await userEvent.keyboard('{Escape}');
      expect(question()).toBeNull();
      expect(editor()).toBeNull();
    }
  );

  it('does not ask after Cancel, and opens empty the next time', async () => {
    await press('New');
    await userEvent.type(screen.getByLabelText('Name'), 'web');
    await press('Cancel');
    expect(question()).toBeNull();
    expect(editor()).toBeNull();

    await press('New');
    expect(screen.getByLabelText('Name')).toHaveValue('');
  });

  it('stores it once when Save is clicked twice', async () => {
    let answer: (result: Result<unknown>) => void = () => {};
    save.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await press('Template');

    const button = screen.getByRole('button', { name: 'Save Manifest' });
    await userEvent.dblClick(button);
    expect(save).toHaveBeenCalledTimes(1);

    // One that failed can be tried again.
    await act(async () => answer({ success: false, error: 'locked' }));
    await userEvent.click(button);
    expect(save).toHaveBeenCalledTimes(2);
  });
});
