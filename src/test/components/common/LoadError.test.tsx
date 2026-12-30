import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { LoadError } from '../../../components/common/LoadError';

describe('LoadError', () => {
  it('announces what could not be loaded, and why', () => {
    const { container } = render(
      <LoadError
        className="of-the-page"
        title="The library could not be loaded"
        error="database is locked"
        onRetry={() => {}}
      />
    );

    const alert = screen.getByRole('alert');
    expect(container.firstChild).toHaveClass('load-error', 'of-the-page');
    expect(alert).toHaveTextContent('The library could not be loaded');
    expect(alert).toHaveTextContent('database is locked');
  });

  it('retries on demand, and says so while the retry runs', () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <LoadError title="Failed" error="down" onRetry={onRetry} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <LoadError title="Failed" error="down" retrying onRetry={onRetry} />
    );
    const button = screen.getByRole('button', { name: 'Retrying…' });
    expect(button).toBeDisabled();
    // Inside it, each retry would have the whole error read again.
    expect(screen.getByRole('alert')).not.toContainElement(button);
  });

  it('takes another text for the button', () => {
    render(
      <LoadError
        title="Failed"
        error="down"
        onRetry={() => {}}
        retryLabel="Try Again"
      />
    );
    expect(
      screen.getByRole('button', { name: 'Try Again' })
    ).toBeInTheDocument();
  });
});
