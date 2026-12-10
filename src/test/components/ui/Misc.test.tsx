import { describe, it, expect, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '../../utils';
import { Chip } from '../../../components/ui/Chip';
import { ModalLayout } from '../../../components/ui/ModalLayout';
import { CodeBlock } from '../../../components/ui/CodeBlock';

describe('Chip', () => {
  it('is neutral by default and takes a tone, an icon and mono text', () => {
    const { container, rerender } = render(<Chip>app.example.com</Chip>);
    expect(container.firstChild).toHaveClass('ui-chip', 'ui-tone-neutral');

    rerender(
      <Chip tone="success" mono icon={<svg data-testid="icon" />}>
        443
      </Chip>
    );
    expect(container.firstChild).toHaveClass(
      'ui-tone-success',
      'ui-chip--mono'
    );
    expect(screen.getByTestId('icon')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('has a remove button when removable', async () => {
    const onRemove = vi.fn();
    const { rerender } = render(<Chip onRemove={onRemove}>web-0</Chip>);
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onRemove).toHaveBeenCalledOnce();

    rerender(
      <Chip onRemove={onRemove} removeLabel="Stop streaming web-0">
        web-0
      </Chip>
    );
    expect(
      screen.getByRole('button', { name: 'Stop streaming web-0' })
    ).toBeInTheDocument();
  });
});

describe('ModalLayout', () => {
  it('renders header, body, footer and a close button', async () => {
    const onClose = vi.fn();
    render(
      <ModalLayout
        title="Pod details"
        subtitle="web-0"
        icon={<svg data-testid="icon" />}
        footer={<button>Done</button>}
        onClose={onClose}
      >
        body
      </ModalLayout>
    );
    expect(
      screen.getByRole('heading', { name: 'Pod details' })
    ).toBeInTheDocument();
    expect(screen.getByText('web-0')).toHaveClass('ui-modal__subtitle');
    expect(screen.getByText('body')).toHaveClass('ui-modal__body');
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('leaves out what is not given', () => {
    const { container } = render(<ModalLayout title="T">b</ModalLayout>);
    expect(container.querySelector('.ui-modal__icon')).toBeNull();
    expect(container.querySelector('.ui-modal__subtitle')).toBeNull();
    expect(container.querySelector('.ui-modal__footer')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('CodeBlock', () => {
  it('renders preformatted text, optionally wrapped, filling or capped', () => {
    const { container, rerender } = render(<CodeBlock>a: 1</CodeBlock>);
    const pre = () => container.querySelector('pre')!;
    expect(pre()).toHaveClass('ui-code');
    expect(pre()).not.toHaveAttribute('style');

    rerender(
      <CodeBlock wrap fill maxHeight="20rem">
        a: 1
      </CodeBlock>
    );
    expect(pre()).toHaveClass('ui-code--wrap', 'ui-code--fill');
    expect(pre()).toHaveStyle({ maxHeight: '20rem' });
  });
});
