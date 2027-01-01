import type { ReactElement } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '../../utils';
import {
  NameCell,
  TextCell,
} from '../../../components/resource-tables/ResourceCells';

const inRow = (cell: ReactElement) => (
  <table>
    <tbody>
      <tr>{cell}</tr>
    </tbody>
  </table>
);

describe('TextCell', () => {
  it.each([
    [undefined, 'table-cell-text'],
    ['default', 'table-cell-text'],
    ['mono', 'table-cell-text-mono'],
    ['muted', 'table-cell-text-muted'],
  ] as const)('variant %s uses the %s class', (variant, className) => {
    render(inRow(<TextCell content="value" variant={variant} />));
    const cell = screen.getByRole('cell', { name: 'value' });
    expect(cell).toHaveClass(`table-cell ${className}`, { exact: true });
  });

  it('has its text as the tooltip, for a column narrower than it', () => {
    render(inRow(<TextCell content="a-long-value" />));
    expect(screen.getByRole('cell')).toHaveAttribute('title', 'a-long-value');
  });

  it('keeps a tooltip of its own', () => {
    render(inRow(<TextCell content="5m" title="30/12/2026, 17:00" />));
    expect(screen.getByRole('cell')).toHaveAttribute(
      'title',
      '30/12/2026, 17:00'
    );
  });
});

describe('NameCell', () => {
  it('renders the name as a log button when a log handler is given', () => {
    const onLogClick = vi.fn();
    render(
      inRow(<NameCell name="web-1" onLogClick={onLogClick} actions={{}} />)
    );

    fireEvent.click(screen.getByRole('button', { name: 'web-1' }));
    expect(onLogClick).toHaveBeenCalledTimes(1);
  });

  it('renders the name as plain text without a log handler', () => {
    render(inRow(<NameCell name="web-1" actions={{}} />));

    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('cell', { name: 'web-1' })).toHaveAttribute(
      'title',
      'web-1'
    );
  });

  it('shows every action whose handler and flag are set and wires it', () => {
    const handlers = {
      onDescribe: vi.fn(),
      onYaml: vi.fn(),
      onRestart: vi.fn(),
      onScale: vi.fn(),
      onRun: vi.fn(),
      onLogs: vi.fn(),
      onExec: vi.fn(),
      onForward: vi.fn(),
      onDelete: vi.fn(),
    };
    render(
      inRow(
        <NameCell
          name="web-1"
          actions={{
            ...handlers,
            showRestart: true,
            showScale: true,
            showRun: true,
            showLogs: true,
            showExec: true,
            showForward: true,
          }}
          extraActions={<button>Plugin action</button>}
        />
      )
    );

    const actions: [string, string, keyof typeof handlers][] = [
      ['Describe web-1', 'Describe Resource', 'onDescribe'],
      ['View YAML for web-1', 'View YAML', 'onYaml'],
      ['Rollout restart for web-1', 'Rollout Restart', 'onRestart'],
      ['Run web-1 now', 'Run Now', 'onRun'],
      ['Scale replicas for web-1', 'Scale Replicas', 'onScale'],
      ['View logs for web-1', 'View Logs', 'onLogs'],
      ['Open shell for web-1', 'Open Shell', 'onExec'],
      ['Forward port for web-1', 'Forward Port', 'onForward'],
      ['Delete web-1', 'Delete Resource', 'onDelete'],
    ];
    for (const [accessibleName, title, handler] of actions) {
      const button = screen.getByRole('button', { name: accessibleName });
      expect(button).toHaveAttribute('title', title);
      fireEvent.click(button);
      expect(handlers[handler]).toHaveBeenCalledTimes(1);
    }
    expect(
      screen.getByRole('button', { name: 'Plugin action' })
    ).toBeInTheDocument();
  });

  it('hides flagged actions whose flag is off or handler is missing', () => {
    render(
      inRow(
        <NameCell
          name="web-1"
          actions={{
            onRestart: vi.fn(),
            onScale: vi.fn(),
            onRun: vi.fn(),
            onLogs: vi.fn(),
            onExec: vi.fn(),
            onForward: vi.fn(),
            showRestart: false,
            showScale: false,
            showRun: false,
            showLogs: false,
            showExec: false,
            showForward: false,
          }}
        />
      )
    );

    expect(screen.queryByRole('button')).toBeNull();
  });

  it('hides flagged actions without a handler even when the flag is on', () => {
    render(
      inRow(
        <NameCell
          name="web-1"
          actions={{
            showRestart: true,
            showScale: true,
            showRun: true,
            showLogs: true,
            showExec: true,
            showForward: true,
          }}
        />
      )
    );

    expect(screen.queryByRole('button')).toBeNull();
  });
});
