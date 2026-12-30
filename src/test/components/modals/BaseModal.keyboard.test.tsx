import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { userEvent } from '@testing-library/user-event';
import { fireEvent, render, screen } from '@testing-library/react';
import { BaseModal } from '../../../components/modals/BaseModal';
import { ConfirmModal } from '../../../components/modals/ConfirmModal';

/**
 * A dialog for who uses the keyboard or a screen reader, and for a mouse that
 * goes down inside and up outside. Every dialog of Shoal is one of these.
 */

function Page({ children }: { children?: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <button onClick={() => setIsOpen(true)}>Open</button>
      <button>Behind</button>
      <BaseModal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        title="Edit"
        footer={
          <>
            <button>Save</button>
            <button disabled>Not now</button>
          </>
        }
      >
        {children ?? <p>Text</p>}
      </BaseModal>
    </>
  );
}

const open = () =>
  userEvent.click(screen.getByRole('button', { name: 'Open' }));

describe('BaseModal with the keyboard', () => {
  it('says that what is behind cannot be used', async () => {
    render(<Page />);
    await open();
    expect(screen.getByRole('dialog', { name: 'Edit' })).toHaveAttribute(
      'aria-modal',
      'true'
    );
  });

  it('takes the focus, and gives it back when it closes', async () => {
    render(<Page />);
    await open();
    expect(screen.getByRole('dialog')).toHaveFocus();

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });

  it('leaves the focus on the field that asks for it', async () => {
    render(
      <Page>
        <input autoFocus aria-label="Name" />
      </Page>
    );
    await open();
    expect(screen.getByLabelText('Name')).toHaveFocus();

    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus();
  });

  it('does not take the focus from where the user has put it meanwhile', async () => {
    const { rerender } = render(
      <BaseModal isOpen onClose={vi.fn()} title="A">
        a
      </BaseModal>
    );
    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    rerender(
      <BaseModal isOpen={false} onClose={vi.fn()} title="A">
        a
      </BaseModal>
    );
    expect(field).toHaveFocus();
    field.remove();
  });

  it('goes round the dialog with Tab, and never behind it', async () => {
    render(<Page />);
    await open();
    const close = screen.getByRole('button', { name: 'Close modal' });
    const save = screen.getByRole('button', { name: 'Save' });

    await userEvent.tab();
    expect(close).toHaveFocus();
    await userEvent.tab();
    expect(save).toHaveFocus();
    await userEvent.tab();
    expect(close).toHaveFocus();
    // Backwards it skips the button that is disabled.
    await userEvent.tab({ shift: true });
    expect(save).toHaveFocus();
  });
});

describe('BaseModal with the mouse', () => {
  it('stays open when the button went down inside, as when selecting text', () => {
    const onClose = vi.fn();
    render(
      <BaseModal isOpen onClose={onClose} title="Edit">
        <textarea defaultValue="kind: Pod" />
      </BaseModal>
    );
    const backdrop = screen
      .getByRole('dialog')
      .closest('.base-modal-overlay') as HTMLElement;

    // What Chromium sends: the click is of what both places have in common.
    fireEvent.mouseDown(screen.getByRole('textbox'));
    fireEvent.mouseUp(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.mouseDown(backdrop);
    fireEvent.mouseUp(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('ConfirmModal', () => {
  const confirm = (
    <ConfirmModal
      isOpen
      onClose={vi.fn()}
      onConfirm={vi.fn()}
      title="Delete pods"
      message="This action cannot be undone."
      confirmLabel="Delete"
    />
  );

  it('is read with its title and its message', () => {
    render(confirm);
    const dialog = screen.getByRole('dialog', { name: 'Delete pods' });
    expect(dialog).toHaveAccessibleDescription('This action cannot be undone.');
    expect(screen.getAllByRole('heading')).toHaveLength(1);
  });

  it('does not start on the button that destroys', () => {
    render(confirm);
    expect(screen.getByRole('dialog')).toHaveFocus();
  });
});
