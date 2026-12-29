import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useCloseOnEscape } from '../../hooks/useCloseOnEscape';

/** A dialog that opens and closes with its button, or closes with Escape. */
function Dialog({ name, onClose }: { name: string; onClose?: () => void }) {
  const [isOpen, setIsOpen] = useState(false);
  // Another function with every render, as most dialogs have.
  useCloseOnEscape(isOpen, () => {
    setIsOpen(false);
    onClose?.();
  });
  return (
    <button onClick={() => setIsOpen(!isOpen)}>
      {name} is {isOpen ? 'open' : 'closed'}
    </button>
  );
}

describe('useCloseOnEscape', () => {
  it('closes the dialogs one by one, the last one opened first', async () => {
    const user = userEvent.setup();
    const page = (
      <>
        <Dialog name="second" />
        <Dialog name="first" />
      </>
    );
    const { rerender } = render(page);
    await user.click(screen.getByText('first is closed'));
    await user.click(screen.getByText('second is closed'));
    // Which does not put the first one on top.
    rerender(page);

    await user.keyboard('{Escape}');
    expect(screen.getByText('second is closed')).toBeInTheDocument();
    expect(screen.getByText('first is open')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.getByText('first is closed')).toBeInTheDocument();
  });

  it('forgets a dialog that closes in another way', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <>
        <Dialog key="a" name="first" />
        <Dialog key="b" name="second" />
      </>
    );
    await user.click(screen.getByText('first is closed'));
    await user.click(screen.getByText('second is closed'));
    rerender(<Dialog key="a" name="first" />);
    await user.keyboard('{Escape}');
    expect(screen.getByText('first is closed')).toBeInTheDocument();
  });

  it('does nothing for a closed dialog, nor for another key', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Dialog name="only" onClose={onClose} />);
    await user.keyboard('{Escape}');
    await user.click(screen.getByText('only is closed'));
    await user.keyboard('a');
    expect(onClose).not.toHaveBeenCalled();
  });
});
