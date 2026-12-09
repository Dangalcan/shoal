import { describe, it, expect, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '../../utils';
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../../components/ui/States';

describe('EmptyState', () => {
  it('renders title, description, a default icon and an action', () => {
    const { container } = render(
      <EmptyState
        title="No releases"
        description="Install a chart to get started."
        action={<button>Browse charts</button>}
      />
    );
    expect(screen.getByText('No releases')).toHaveClass('ui-empty__title');
    expect(
      screen.getByText('Install a chart to get started.')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Browse charts' })
    ).toBeInTheDocument();
    expect(container.querySelector('.ui-empty__icon svg')).not.toBeNull();
  });

  it('renders only the title when nothing else is given, compactly', () => {
    const { container } = render(
      <EmptyState title="Nothing" icon={<svg data-testid="i" />} compact />
    );
    expect(container.firstChild).toHaveClass('ui-empty--compact');
    expect(screen.getByTestId('i')).toBeInTheDocument();
    expect(container.querySelector('.ui-empty__description')).toBeNull();
    expect(container.querySelector('.ui-empty__action')).toBeNull();
  });
});

describe('ErrorState', () => {
  it('announces the error and retries', async () => {
    const onRetry = vi.fn();
    render(<ErrorState message="kubectl: forbidden" onRetry={onRetry} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong');
    expect(alert).toHaveTextContent('kubectl: forbidden');
    await userEvent.click(screen.getByRole('button', { name: /Retry/ }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('takes a title and has no Retry without onRetry', () => {
    render(<ErrorState title="Scan failed" message="timeout" />);
    expect(screen.getByText('Scan failed')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('LoadingState', () => {
  it('shows the spinner with a label', () => {
    const { rerender } = render(<LoadingState />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    rerender(<LoadingState label="Scanning RBAC…" />);
    expect(screen.getByRole('status')).toHaveTextContent('Scanning RBAC…');
  });
});
