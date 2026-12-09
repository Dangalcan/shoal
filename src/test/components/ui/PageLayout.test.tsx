import { describe, it, expect } from 'vitest';
import { render, screen } from '../../utils';
import { Page } from '../../../components/ui/Page';
import { PageHeader } from '../../../components/ui/PageHeader';
import { Toolbar } from '../../../components/ui/Toolbar';
import { toneClass } from '../../../components/ui/tone';

describe('Page', () => {
  it('pads the page by default', () => {
    const { container } = render(<Page>Body</Page>);
    expect(container.firstChild).toHaveClass('ui-page');
    expect(container.firstChild).not.toHaveClass('ui-page--flush');
  });

  it('lays out edge to edge with padding none', () => {
    const { container } = render(
      <Page padding="none" className="extra">
        Body
      </Page>
    );
    expect(container.firstChild).toHaveClass(
      'ui-page',
      'ui-page--flush',
      'extra'
    );
  });
});

describe('PageHeader', () => {
  it('renders the title as the page heading, with subtitle and actions', () => {
    render(
      <PageHeader
        title="Helm Manager"
        subtitle="Releases in kind-edu"
        actions={<button>Refresh</button>}
      />
    );
    expect(
      screen.getByRole('heading', { level: 1, name: 'Helm Manager' })
    ).toHaveClass('ui-page-header__title');
    expect(screen.getByText('Releases in kind-edu')).toHaveClass(
      'ui-page-header__subtitle'
    );
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
  });

  it('shows the icon in a tile of its tone, primary by default', () => {
    const { container, rerender } = render(
      <PageHeader title="T" icon={<svg data-testid="icon" />} />
    );
    const tile = () => container.querySelector('.ui-page-header__icon')!;
    expect(tile()).toHaveClass('ui-tone-primary');
    expect(screen.getByTestId('icon')).toBeInTheDocument();

    rerender(<PageHeader title="T" icon={<svg />} tone="warning" />);
    expect(tile()).toHaveClass('ui-tone-warning');
  });

  it('renders no icon tile, actions or body when not given', () => {
    const { container } = render(<PageHeader title="T" />);
    expect(container.querySelector('.ui-page-header__icon')).toBeNull();
    expect(container.querySelector('.ui-page-header__actions')).toBeNull();
    expect(container.querySelector('.ui-page-header__body')).toBeNull();
    expect(container.querySelector('.ui-page-header__subtitle')).toBeNull();
  });

  it('puts children under the title row, and has a compact form', () => {
    const { container } = render(
      <PageHeader title="Logs" compact>
        <div>tabs</div>
      </PageHeader>
    );
    expect(container.firstChild).toHaveClass('ui-page-header--compact');
    expect(container.querySelector('.ui-page-header__body')).toHaveTextContent(
      'tabs'
    );
  });
});

describe('Toolbar', () => {
  it('renders start controls and, when given, end controls', () => {
    const { container, rerender } = render(<Toolbar>search</Toolbar>);
    expect(container.querySelector('.ui-toolbar__start')).toHaveTextContent(
      'search'
    );
    expect(container.querySelector('.ui-toolbar__end')).toBeNull();

    rerender(<Toolbar end="3 items">search</Toolbar>);
    expect(container.querySelector('.ui-toolbar__end')).toHaveTextContent(
      '3 items'
    );
  });
});

describe('toneClass', () => {
  it('defaults to neutral', () => {
    expect(toneClass()).toBe('ui-tone-neutral');
    expect(toneClass('purple')).toBe('ui-tone-purple');
  });
});
