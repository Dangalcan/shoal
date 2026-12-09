import { describe, it, expect } from 'vitest';
import { render, screen } from '../../utils';
import { Card } from '../../../components/ui/Card';

describe('Card Component', () => {
  it('renders children correctly', () => {
    render(<Card>Card Content</Card>);
    expect(screen.getByText('Card Content')).toBeInTheDocument();
  });

  it('renders with title', () => {
    render(<Card title="Test Title">Content</Card>);
    expect(screen.getByText('Test Title')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent(
      'Test Title'
    );
  });

  it('renders with header action', () => {
    const Action = () => <button data-testid="card-action">Action</button>;
    render(<Card headerAction={<Action />}>Content</Card>);
    expect(screen.getByTestId('card-action')).toBeInTheDocument();
  });

  it('applies custom className', () => {
    const { container } = render(
      <Card className="custom-card-class">Content</Card>
    );
    expect(container.firstChild).toHaveClass('custom-card-class');
  });

  it('renders a subtitle under the title', () => {
    render(
      <Card title="Releases" subtitle="3 namespaces">
        Content
      </Card>
    );
    expect(screen.getByText('3 namespaces')).toHaveClass('ui-card-subtitle');
  });

  it('pads the body by size, and not at all for padding none', () => {
    const { container, rerender } = render(<Card>Content</Card>);
    const body = () => container.querySelector('.ui-card-content')!;
    expect(body().className).toBe('ui-card-content');

    rerender(<Card padding="sm">Content</Card>);
    expect(body()).toHaveClass('ui-card-content--sm');

    rerender(<Card padding="none">Content</Card>);
    expect(body()).toHaveClass('ui-card-content--none');
  });

  it('renders a header for an icon alone', () => {
    const { container } = render(
      <Card icon={<svg data-testid="card-icon" />}>Content</Card>
    );
    expect(screen.getByTestId('card-icon')).toBeInTheDocument();
    expect(container.querySelector('.ui-card-header')).toBeInTheDocument();
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('renders no header without title, action or icon', () => {
    const { container } = render(<Card>Content</Card>);
    expect(container.querySelector('.ui-card-header')).toBeNull();
  });

  it('renders title and action together', () => {
    render(
      <Card title="Title" headerAction={<button>Action</button>}>
        Content
      </Card>
    );
    expect(screen.getByText('Title')).toBeInTheDocument();
    expect(screen.getByText('Action')).toBeInTheDocument();
  });
});
