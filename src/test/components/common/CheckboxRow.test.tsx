import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { CheckboxRow } from '../../../components/common/CheckboxRow';

describe('CheckboxRow', () => {
  it('gives the new state, also with a click on its text', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <CheckboxRow checked={false} onChange={onChange}>
        Delete what is inside
      </CheckboxRow>
    );
    const checkbox = screen.getByRole('checkbox', {
      name: 'Delete what is inside',
    });
    expect(checkbox).not.toBeChecked();

    fireEvent.click(screen.getByText('Delete what is inside'));
    expect(onChange).toHaveBeenLastCalledWith(true);

    rerender(
      <CheckboxRow checked onChange={onChange}>
        Delete what is inside
      </CheckboxRow>
    );
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it('can be disabled', () => {
    const { container } = render(
      <CheckboxRow checked={false} onChange={() => {}} disabled className="off">
        Create the namespace
      </CheckboxRow>
    );
    expect(screen.getByRole('checkbox')).toBeDisabled();
    expect(container.firstChild).toHaveClass('checkbox-row', 'off');
  });
});
