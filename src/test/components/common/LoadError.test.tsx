import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { LoadError } from '../../../components/common/LoadError';

describe('LoadError', () => {
  it('announces what could not be loaded, and why', () => {
    render(
      <LoadError
        className="of-the-page"
        title="The library could not be loaded"
        error="database is locked"
        onRetry={() => {}}
      />
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveClass('load-error', 'of-the-page');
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
    expect(screen.getByRole('button', { name: 'Retrying…' })).toBeDisabled();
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
