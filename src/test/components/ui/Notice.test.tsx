import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Notice } from '../../../components/ui/Notice';

describe('Notice', () => {
  it('is only text without a role, a title or an action', () => {
    const { container } = render(<Notice>Build it first.</Notice>);

    expect(container.firstChild).toHaveClass('ui-notice', { exact: true });
    expect(container.firstChild).not.toHaveAttribute('role');
    expect(container).toHaveTextContent(/^Build it first\.$/);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('is announced with its title, and has the action', () => {
    const onClick = vi.fn();
    render(
      <Notice
        role="status"
        title="Could not refresh pods"
        className="of-the-page"
        action={<button onClick={onClick}>Try again</button>}
      >
        The list is old.
      </Notice>
    );

    const notice = screen.getByRole('status');
    expect(notice).toHaveClass('ui-notice', 'of-the-page');
    expect(notice).toHaveTextContent('Could not refresh pods');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
