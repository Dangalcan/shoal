import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import userEvent from '@testing-library/user-event';
import { render, screen } from '../../utils';
import { Tabs, type TabItem } from '../../../components/ui/Tabs';

const ITEMS: TabItem[] = [
  { id: 'releases', label: 'Releases', count: 3 },
  { id: 'charts', label: 'Charts', icon: <svg data-testid="charts-icon" /> },
  { id: 'off', label: 'Disabled', disabled: true },
  { id: 'repos', label: 'Repositories' },
];

function Controlled({ onChange }: { onChange?: (id: string) => void }) {
  const [value, setValue] = useState('releases');
  return (
    <Tabs
      items={ITEMS}
      value={value}
      ariaLabel="Helm views"
      onChange={(id) => {
        setValue(id);
        onChange?.(id);
      }}
    />
  );
}

describe('Tabs', () => {
  it('renders a tab list with the selected tab active and counts', () => {
    render(<Controlled />);
    expect(
      screen.getByRole('tablist', { name: 'Helm views' })
    ).toBeInTheDocument();
    const selected = screen.getByRole('tab', { name: /Releases/ });
    expect(selected).toHaveAttribute('aria-selected', 'true');
    expect(selected).toHaveClass('ui-tab--active');
    expect(selected).toHaveAttribute('tabindex', '0');
    expect(screen.getByText('3')).toHaveClass('ui-tab__count');
    expect(screen.getByRole('tab', { name: 'Charts' })).toHaveAttribute(
      'tabindex',
      '-1'
    );
    expect(screen.getByTestId('charts-icon')).toBeInTheDocument();
  });

  it('selects a tab on click', async () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    await userEvent.click(screen.getByRole('tab', { name: 'Charts' }));
    expect(onChange).toHaveBeenCalledWith('charts');
    expect(screen.getByRole('tab', { name: 'Charts' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
  });

  it('moves with the arrow keys, Home and End, skipping disabled tabs', async () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    screen.getByRole('tab', { name: /Releases/ }).focus();

    await userEvent.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('charts');
    expect(screen.getByRole('tab', { name: 'Charts' })).toHaveFocus();

    await userEvent.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('repos');

    await userEvent.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('releases');

    await userEvent.keyboard('{ArrowLeft}');
    expect(onChange).toHaveBeenLastCalledWith('repos');

    await userEvent.keyboard('{Home}');
    expect(onChange).toHaveBeenLastCalledWith('releases');

    await userEvent.keyboard('{End}');
    expect(onChange).toHaveBeenLastCalledWith('repos');
  });

  it('ignores other keys', async () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    screen.getByRole('tab', { name: /Releases/ }).focus();
    await userEvent.keyboard('a');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('stays put when every other tab is disabled, and has a small size', async () => {
    const onChange = vi.fn();
    const { container } = render(
      <Tabs
        size="sm"
        value="a"
        onChange={onChange}
        items={[
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B', disabled: true },
        ]}
      />
    );
    expect(container.firstChild).toHaveClass('ui-tabs--sm');
    screen.getByRole('tab', { name: 'A' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('a');
  });
});
