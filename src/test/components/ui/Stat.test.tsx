import { describe, it, expect, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '../../utils';
import { StatCard, StatGrid } from '../../../components/ui/Stat';

describe('StatGrid', () => {
  it('fills the row by default and takes a fixed column count', () => {
    const { container, rerender } = render(<StatGrid>x</StatGrid>);
    expect(container.firstChild).toHaveClass('ui-stat-grid');
    expect((container.firstChild as HTMLElement).className).not.toMatch(
      /--cols-/
    );

    rerender(
      <StatGrid columns={4} compact>
        x
      </StatGrid>
    );
    expect(container.firstChild).toHaveClass(
      'ui-stat-grid--cols-4',
      'ui-stat-grid--compact'
    );
  });
});

describe('StatCard', () => {
  it('renders label, value and hint, with the icon in a primary tile', () => {
    const { container } = render(
      <StatCard
        label="Roles"
        value={79}
        hint="68 cluster-wide"
        icon={<svg data-testid="icon" />}
      />
    );
    expect(screen.getByText('Roles')).toHaveClass('ui-stat-card__label');
    expect(screen.getByText('79')).toHaveClass('ui-stat-card__value');
    expect(screen.getByText('68 cluster-wide')).toHaveClass(
      'ui-stat-card__hint'
    );
    expect(container.querySelector('.ui-stat-card__icon')).toHaveClass(
      'ui-tone-primary'
    );
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders no icon tile or hint when not given', () => {
    const { container } = render(<StatCard label="L" value="0" compact />);
    expect(container.querySelector('.ui-stat-card__icon')).toBeNull();
    expect(container.querySelector('.ui-stat-card__hint')).toBeNull();
    expect(container.firstChild).toHaveClass('ui-stat-card--compact');
  });

  it('becomes a toggle button when clickable', async () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <StatCard label="Failed" value={2} tone="error" onClick={onClick} />
    );
    const button = screen.getByRole('button', { name: /Failed/ });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();

    rerender(<StatCard label="Failed" value={2} onClick={onClick} selected />);
    expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button')).toHaveClass('ui-stat-card--selected');
  });
});
