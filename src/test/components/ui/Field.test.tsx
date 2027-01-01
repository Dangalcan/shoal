import { describe, it, expect, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { render, screen } from '../../utils';
import {
  Checkbox,
  RadioGroup,
  SearchInput,
  Select,
  TextArea,
  TextInput,
} from '../../../components/ui/Field';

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

describe('TextInput', () => {
  it('reports edits, names itself and passes keys on', () => {
    const onChange = vi.fn();
    const onKeyDown = vi.fn();
    render(
      <TextInput
        value="web"
        onChange={onChange}
        onKeyDown={onKeyDown}
        placeholder="Release name"
      />
    );
    const input = screen.getByRole('textbox', { name: 'Release name' });
    expect(input).toHaveAttribute('type', 'text');
    expect(input).not.toHaveAttribute('aria-invalid');
    fireEvent.change(input, { target: { value: 'web-2' } });
    expect(onChange).toHaveBeenCalledWith('web-2');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onKeyDown).toHaveBeenCalledOnce();
  });

  it('can be monospace, invalid, disabled and of another type', () => {
    render(
      <TextInput
        value="8080"
        onChange={vi.fn()}
        type="number"
        mono
        invalid
        disabled
        ariaLabel="Port"
      />
    );
    const input = screen.getByRole('spinbutton', { name: 'Port' });
    expect(input).toHaveClass('ui-input--mono', 'ui-input--invalid');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toBeDisabled();
  });
});

describe('SearchInput keys', () => {
  it('passes key presses to onKeyDown', () => {
    const onKeyDown = vi.fn();
    render(<SearchInput value="" onChange={vi.fn()} onKeyDown={onKeyDown} />);
    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
    expect(onKeyDown).toHaveBeenCalledOnce();
  });
});

describe('Checkbox', () => {
  it('gives the new state, also with a click on its text', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Checkbox checked={false} onChange={onChange}>
        Delete what is inside
      </Checkbox>
    );
    const checkbox = screen.getByRole('checkbox', {
      name: 'Delete what is inside',
    });
    expect(checkbox).not.toBeChecked();

    fireEvent.click(screen.getByText('Delete what is inside'));
    expect(onChange).toHaveBeenLastCalledWith(true);

    rerender(
      <Checkbox checked onChange={onChange}>
        Delete what is inside
      </Checkbox>
    );
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('can be disabled', () => {
    render(
      <Checkbox checked={false} onChange={() => {}} disabled className="off">
        Create the namespace
      </Checkbox>
    );
    const checkbox = screen.getByRole('checkbox');
    expect(checkbox).toBeDisabled();
    expect(checkbox.parentElement).toHaveClass('ui-checkbox', 'off');
  });
});

describe('RadioGroup', () => {
  const options = [
    { value: 'compose', label: 'Docker Compose', hint: 'One file.' },
    { value: 'nomad', label: 'Nomad' },
  ];

  it('gives the value of the one that is chosen, also with a click on its text', () => {
    const onChange = vi.fn();
    render(
      <RadioGroup
        value="nomad"
        onChange={onChange}
        options={options}
        ariaLabel="Migrate from"
        className="sources"
      />
    );
    const group = screen.getByRole('radiogroup', { name: 'Migrate from' });
    expect(group).toHaveClass('ui-radio-group', 'sources');
    // Its name is the label; the hint is read after it.
    const compose = screen.getByRole('radio', { name: 'Docker Compose' });
    expect(compose).toHaveAccessibleDescription('One file.');
    expect(compose).not.toBeChecked();
    const nomad = screen.getByRole('radio', { name: 'Nomad' });
    expect(nomad).not.toHaveAccessibleDescription();
    expect(nomad).toBeChecked();

    fireEvent.click(screen.getByText('One file.'));
    expect(onChange).toHaveBeenCalledExactlyOnceWith('compose');
  });

  it('starts with the focus on the chosen one when it is asked to', () => {
    render(
      <RadioGroup
        value="nomad"
        onChange={vi.fn()}
        options={options}
        ariaLabel="Migrate from"
        autoFocus
      />
    );
    expect(screen.getByRole('radio', { name: 'Nomad' })).toHaveFocus();
  });

  it('has nothing chosen without a value, and can be disabled', () => {
    render(
      <RadioGroup
        value={undefined}
        onChange={vi.fn()}
        options={options}
        ariaLabel="Migrate from"
        disabled
        autoFocus
      />
    );
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio).not.toBeChecked();
      expect(radio).toBeDisabled();
      expect(radio).not.toHaveFocus();
    }
  });

  it('keeps two groups of the same page apart', () => {
    render(
      <>
        <RadioGroup
          value="nomad"
          onChange={vi.fn()}
          options={options}
          ariaLabel="One"
        />
        <RadioGroup
          value="compose"
          onChange={vi.fn()}
          options={options}
          ariaLabel="Two"
        />
      </>
    );
    expect(screen.getAllByRole('radio', { checked: true })).toHaveLength(2);
  });
});
