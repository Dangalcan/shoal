import { describe, it, expect, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { render, screen } from '../../utils';
import { SearchInput, Select, TextArea } from '../../../components/ui/Field';

describe('SearchInput', () => {
  it('reports what is typed and names itself from the placeholder', () => {
    const onChange = vi.fn();
    render(
      <SearchInput value="" onChange={onChange} placeholder="Search pods" />
    );
    const input = screen.getByRole('searchbox', { name: 'Search pods' });
    fireEvent.change(input, { target: { value: 'web' } });
    expect(onChange).toHaveBeenCalledWith('web');
  });

  it('shows a clear button only while there is text', async () => {
    const onClear = vi.fn();
    const { rerender } = render(
      <SearchInput value="" onChange={vi.fn()} onClear={onClear} />
    );
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();

    rerender(
      <SearchInput
        value="web"
        onChange={vi.fn()}
        onClear={onClear}
        ariaLabel="Filter"
      />
    );
    expect(
      screen.getByRole('searchbox', { name: 'Filter' })
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onClear).toHaveBeenCalledOnce();
  });
});

describe('Select', () => {
  it('lists string and object options and reports the choice', async () => {
    const onChange = vi.fn();
    render(
      <Select
        value="all"
        onChange={onChange}
        ariaLabel="Namespace"
        options={[{ value: 'all', label: 'All namespaces' }, 'default']}
      />
    );
    const select = screen.getByRole('combobox', { name: 'Namespace' });
    expect(screen.getByRole('option', { name: 'All namespaces' })).toHaveValue(
      'all'
    );
    await userEvent.selectOptions(select, 'default');
    expect(onChange).toHaveBeenCalledWith('default');
  });

  it('leaves room for an icon only when given one', () => {
    const { rerender } = render(
      <Select value="a" onChange={vi.fn()} options={['a']} />
    );
    expect(screen.getByRole('combobox')).not.toHaveClass(
      'ui-field__control--with-icon'
    );
    rerender(
      <Select
        value="a"
        onChange={vi.fn()}
        options={['a']}
        icon={<svg data-testid="icon" />}
        disabled
      />
    );
    expect(screen.getByRole('combobox')).toHaveClass(
      'ui-field__control--with-icon'
    );
    expect(screen.getByRole('combobox')).toBeDisabled();
    expect(screen.getByTestId('icon')).toBeInTheDocument();
  });
});

describe('TextArea', () => {
  it('reports edits and can be monospace', () => {
    const onChange = vi.fn();
    render(
      <TextArea value="a: 1" onChange={onChange} mono placeholder="values" />
    );
    const area = screen.getByRole('textbox', { name: 'values' });
    expect(area).toHaveClass('ui-textarea--mono');
    fireEvent.change(area, { target: { value: 'a: 2' } });
    expect(onChange).toHaveBeenCalledWith('a: 2');
  });

  it('works read-only without an onChange', () => {
    render(<TextArea value="x" readOnly ariaLabel="manifest" />);
    const area = screen.getByRole('textbox', { name: 'manifest' });
    expect(area).toHaveAttribute('readonly');
    expect(() =>
      fireEvent.change(area, { target: { value: 'y' } })
    ).not.toThrow();
  });
});
