/**
 * The bundled Namespace Watcher plugin's page (plugins/namespace-watcher/
 * renderer.js), loaded as the plugin frame loads it, rendered with the real
 * K8sUI kit and driven through a fake window.k8sPlugin.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import {
  fakePluginSdk,
  loadPluginRenderer,
} from '../helpers/plugin-renderer-harness';
import type { FakePluginSdk } from '../helpers/plugin-renderer-harness';

const NOW = new Date('2026-06-01T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const namespace = (
  name: string | undefined,
  extra: {
    phase?: string;
    created?: string;
    labels?: object;
    annotations?: object;
  } = {}
) => ({
  metadata: {
    ...(name ? { name } : {}),
    ...(extra.created ? { creationTimestamp: extra.created } : {}),
    ...(extra.labels ? { labels: extra.labels } : {}),
    ...(extra.annotations ? { annotations: extra.annotations } : {}),
  },
  ...(extra.phase ? { status: { phase: extra.phase } } : {}),
});

const NAMESPACES = [
  namespace('default', { phase: 'Active', created: ago(40 * DAY) }),
  namespace('kube-system', { phase: 'Active', created: ago(3 * DAY) }),
  namespace('team-a', {
    phase: 'Active',
    created: ago(30 * 1000),
    labels: { a: '1', b: '2', c: '3', d: '4', e: '5' },
    annotations: { owner: 'ana' },
  }),
  namespace('team-b', { phase: 'Terminating', created: ago(5 * MIN) }),
  namespace('team-c', { phase: 'Gone', created: ago(2 * HOUR) }),
  namespace('team-d'),
];

/** getResources answers by resource type. */
function answerResources(
  sdk: FakePluginSdk,
  byType: Record<string, unknown[] | Error>
) {
  sdk.kubernetes.getResources.mockImplementation(async (args: unknown) => {
    const { resourceType } = args as { resourceType: string };
    const answer = byType[resourceType] ?? [];
    if (answer instanceof Error) throw answer;
    return answer;
  });
}

/** The page, with the answers to what it asks when it appears. */
async function renderPage(sdk: FakePluginSdk) {
  const { page } = await loadPluginRenderer('namespace-watcher', sdk);
  return act(async () => render(React.createElement(page!)));
}

/** The figure of a stat card, found by its label. */
const stat = (label: string) =>
  screen.getByText(label, { selector: '.ui-stat-card__label' }).nextSibling
    ?.textContent;

/** The table row of a namespace. */
const row = (name: string) =>
  screen.getByText(name).closest('tr') as HTMLTableRowElement;

const age = (name: string) => row(name).cells[5]!.textContent;

const searchBox = () =>
  screen.getByRole('searchbox', { name: 'Search namespaces' });

describe('namespace-watcher renderer', () => {
  let sdk: FakePluginSdk;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
    sdk = fakePluginSdk();
    answerResources(sdk, {
      namespaces: NAMESPACES,
      pods: [
        { metadata: { namespace: 'team-a' } },
        { metadata: { namespace: 'team-a' } },
      ],
      deployments: [{ metadata: { namespace: 'team-a' } }],
      services: new Error('forbidden'),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('registers its page and nothing else', async () => {
    const registered = await loadPluginRenderer('namespace-watcher', sdk);
    expect(registered.page).toBeTypeOf('function');
    expect(registered.widgets).toEqual({});
    expect(registered.modals).toEqual({});
  });

  it('shows the page header and a loading state until the namespaces arrive', async () => {
    let answer!: (list: unknown) => void;
    sdk.kubernetes.getResources.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve))
    );
    await renderPage(sdk);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Namespace Watcher' })
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Loading namespaces…');

    await act(async () => answer([]));
    expect(await screen.findByText('No namespaces found')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('lists the namespaces that are not system ones, with phase, counts and age', async () => {
    await renderPage(sdk);

    expect(await screen.findByText('team-a')).toBeInTheDocument();
    expect(screen.queryByText('kube-system')).not.toBeInTheDocument();
    expect(screen.getByText('Namespaces in kind-dev')).toBeInTheDocument();
    expect(screen.getByText('4 shown')).toBeInTheDocument();

    // Stat cards: 6 in all, 3 Active, 1 Terminating, 2 system.
    expect(stat('Total')).toBe('6');
    expect(stat('Active')).toBe('3');
    expect(stat('Terminating')).toBe('1');
    expect(stat('System')).toBe('2');

    expect(
      screen.getAllByRole('columnheader').map((th) => th.textContent)
    ).toEqual(['Name', 'Phase', 'Pods', 'Deployments', 'Services', 'Age']);

    // Counts: team-a has 2 pods and 1 deployment; services failed (—).
    await waitFor(() => expect(row('team-a').cells[2]).toHaveTextContent('2'));
    const cells = [...row('team-a').cells].map((c) => c.textContent);
    expect(cells.slice(1)).toEqual(['Active', '2', '1', '—', '30s']);

    expect(age('team-b')).toBe('5m');
    expect(age('team-c')).toBe('2h');
    expect(age('team-d')).toBe('—');
    expect(within(row('team-b')).getByText('Terminating')).toBeVisible();
    expect(within(row('team-c')).getByText('Gone')).toBeVisible();
    expect(within(row('team-d')).getByText('Unknown')).toBeVisible();
  });

  it('shows the counts as loading while they are fetched', async () => {
    let answerPods!: (list: unknown) => void;
    sdk.kubernetes.getResources.mockImplementation(async (args: unknown) => {
      const { resourceType } = args as { resourceType: string };
      if (resourceType === 'namespaces') return NAMESPACES;
      if (resourceType === 'pods') {
        return new Promise((resolve) => (answerPods = resolve));
      }
      return [];
    });
    await renderPage(sdk);

    expect(await screen.findByText('Loading counts…')).toBeInTheDocument();
    await act(async () => answerPods([]));
    await waitFor(() =>
      expect(screen.queryByText('Loading counts…')).not.toBeInTheDocument()
    );
    expect(row('team-a').cells[2]).toHaveTextContent('0');
  });

  it('toggles system namespaces, and shows their age in days and months', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await renderPage(sdk);
    await screen.findByText('team-a');

    const toggle = screen.getByRole('button', { name: 'Show system' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('kube-system')).toBeInTheDocument();
    expect(screen.getAllByText('system')).toHaveLength(2);
    expect(screen.getByText('6 shown')).toBeInTheDocument();
    expect(age('kube-system')).toBe('3d');
    expect(age('default')).toBe('1mo');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('kube-system')).not.toBeInTheDocument();
  });

  it('starts with system namespaces shown when the settings say so', async () => {
    sdk.settings.get.mockResolvedValue({ showSystemNamespaces: true });
    await renderPage(sdk);
    expect(await screen.findByText('kube-system')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show system' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('filters by name, says when nothing matches, and clears the search', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await renderPage(sdk);
    await screen.findByText('team-a');

    await user.type(searchBox(), 'TEAM-B');
    expect(screen.getByText('1 shown')).toBeInTheDocument();
    expect(screen.queryByText('team-a')).not.toBeInTheDocument();

    await user.clear(searchBox());
    await user.type(searchBox(), 'nothing-like-this');
    expect(
      screen.getByText('No namespaces match your search')
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(searchBox()).toHaveValue('');
    expect(screen.getByText('team-a')).toBeInTheDocument();
  });

  describe('a row opened for details', () => {
    it('shows labels, annotations, creation time, quotas and limit ranges', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      answerResources(sdk, {
        namespaces: NAMESPACES,
        resourcequotas: [
          {
            metadata: { name: 'compute' },
            status: { hard: { pods: '10', cpu: '4' }, used: { pods: '2' } },
          },
          { metadata: { name: 'spec-only' }, spec: { hard: { secrets: '5' } } },
          { metadata: { name: 'empty' } },
        ],
        limitranges: [
          {
            metadata: { name: 'defaults' },
            spec: {
              limits: [
                {
                  type: 'Container',
                  default: { cpu: '500m', memory: '256Mi' },
                  max: { cpu: '1' },
                },
                { type: 'Pod', min: { memory: '64Mi' } },
                {},
              ],
            },
          },
          { metadata: { name: 'bare' } },
        ],
      });
      await renderPage(sdk);
      await user.click(await screen.findByText('team-a'));

      expect(screen.getByRole('heading', { name: 'Labels' })).toBeVisible();
      expect(screen.getByText('a=1')).toBeInTheDocument();
      expect(screen.getByText('+1')).toBeInTheDocument();
      expect(screen.getByText('owner')).toBeInTheDocument();
      expect(screen.getByText('ana')).toBeInTheDocument();
      expect(
        screen.getByText(new Date(ago(30 * 1000)).toLocaleString())
      ).toBeInTheDocument();

      expect(await screen.findByText('Quota: compute')).toBeInTheDocument();
      expect(screen.getByText('2 / 10')).toBeInTheDocument();
      expect(screen.getByText('4')).toBeInTheDocument();
      expect(screen.getByText('Quota: spec-only')).toBeInTheDocument();
      expect(screen.getByText('LimitRange: defaults')).toBeInTheDocument();
      expect(
        screen.getByText('default: cpu=500m mem=256Mi · max: cpu=1 mem=—')
      ).toBeInTheDocument();
      expect(screen.getByText('min: cpu=— mem=64Mi')).toBeInTheDocument();
      expect(screen.getByText('Limit')).toBeInTheDocument();
      expect(screen.getByText('LimitRange: bare')).toBeInTheDocument();
      expect(sdk.kubernetes.getResources).toHaveBeenCalledWith({
        contextName: 'kind-dev',
        resourceType: 'resourcequotas',
        namespace: 'team-a',
      });

      // Closing and reopening does not fetch the quotas again.
      const quotaCalls = () =>
        sdk.kubernetes.getResources.mock.calls.filter(
          ([a]) =>
            (a as { resourceType: string }).resourceType === 'resourcequotas'
        ).length;
      await user.click(screen.getByText('team-a'));
      expect(screen.queryByText('Quota: compute')).not.toBeInTheDocument();
      await user.click(screen.getByText('team-a'));
      expect(quotaCalls()).toBe(1);
    });

    it('opens from the keyboard and says while the quotas load', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      let answerQuotas!: (list: unknown) => void;
      sdk.kubernetes.getResources.mockImplementation(async (args: unknown) => {
        const { resourceType } = args as { resourceType: string };
        if (resourceType === 'namespaces') return NAMESPACES;
        if (resourceType === 'resourcequotas') {
          return new Promise((resolve) => (answerQuotas = resolve));
        }
        return [];
      });
      await renderPage(sdk);
      await screen.findByText('team-a');

      row('team-a').focus();
      await user.keyboard('{Enter}');
      expect(screen.getByText('Loading…')).toBeInTheDocument();

      await act(async () => answerQuotas([]));
      expect(
        await screen.findByText('No quotas or limit ranges')
      ).toBeInTheDocument();
    });

    it('lists a few labels without an overflow chip', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      answerResources(sdk, {
        namespaces: [namespace('team-x', { labels: { tier: 'web' } })],
        // An answer that is not a list counts as none.
        resourcequotas: { items: [] } as unknown as unknown[],
      });
      await renderPage(sdk);
      await user.click(await screen.findByText('team-x'));

      expect(screen.getByText('tier=web')).toBeInTheDocument();
      expect(screen.getByTitle('tier=web')).toBeInTheDocument();
      expect(screen.queryByText(/^\+\d/)).not.toBeInTheDocument();
      expect(
        await screen.findByText('No quotas or limit ranges')
      ).toBeInTheDocument();
    });

    it('says when a namespace has no labels, annotations, date or quotas', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      answerResources(sdk, {
        namespaces: NAMESPACES,
        resourcequotas: new Error('forbidden'),
      });
      await renderPage(sdk);
      await user.click(await screen.findByText('team-d'));

      expect(screen.getByText('No labels')).toBeInTheDocument();
      expect(screen.getByText('No annotations')).toBeInTheDocument();
      expect(
        await screen.findByText('No quotas or limit ranges')
      ).toBeInTheDocument();
    });

    it('does not fetch quotas without a context', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      sdk.kubernetes.getCurrentContext.mockResolvedValue(null);
      await renderPage(sdk);
      expect(
        await screen.findByText('Namespaces in the current context')
      ).toBeInTheDocument();
      await user.click(await screen.findByText('team-a'));

      expect(screen.getByText('No quotas or limit ranges')).toBeInTheDocument();
      expect(sdk.kubernetes.getResources).toHaveBeenCalledTimes(1);
    });
  });

  it('shows the error with a Retry that loads again', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    sdk.kubernetes.getCurrentContext.mockRejectedValueOnce(
      new Error('no kubeconfig')
    );
    await renderPage(sdk);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Failed to load namespaces');
    expect(alert).toHaveTextContent('no kubeconfig');

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('team-a')).toBeInTheDocument();
  });

  it('falls back to a generic message for an error without one', async () => {
    sdk.kubernetes.getCurrentContext.mockRejectedValueOnce({});
    await renderPage(sdk);
    expect(await screen.findByText('Unexpected error')).toBeInTheDocument();
  });

  it('treats an answer that is not a list as no namespaces', async () => {
    answerResources(sdk, {});
    sdk.kubernetes.getResources.mockResolvedValue({ items: 'nope' });
    await renderPage(sdk);
    expect(await screen.findByText('No namespaces found')).toBeInTheDocument();
  });

  it('counts nothing for namespaces without a name, and searches past them', async () => {
    // Kubernetes never sends one. Its row has no key either, and React says so.
    const written = vi.spyOn(console, 'error').mockImplementation(() => {});
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    answerResources(sdk, {
      namespaces: [
        namespace(undefined, { phase: 'Active' }),
        namespace('team-a'),
      ],
      pods: { not: 'a list' } as unknown as unknown[],
    });
    await renderPage(sdk);
    // The nameless namespace shows as "—" and is not a system one.
    expect(await screen.findByText('2 shown')).toBeInTheDocument();

    await user.type(searchBox(), 'team');
    expect(screen.getByText('1 shown')).toBeInTheDocument();
    written.mockRestore();
  });

  it('copes with settings that come back empty', async () => {
    sdk.settings.get.mockResolvedValue(null);
    await renderPage(sdk);
    expect(await screen.findByText('team-a')).toBeInTheDocument();
    expect(screen.queryByText('kube-system')).not.toBeInTheDocument();
  });

  it('refreshes on the interval from the settings and with the Refresh button', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    sdk.settings.get.mockResolvedValue({ refreshInterval: 5 });
    await renderPage(sdk);
    await screen.findByText('team-a');
    const namespaceCalls = () =>
      sdk.kubernetes.getResources.mock.calls.filter(
        ([a]) => (a as { resourceType: string }).resourceType === 'namespaces'
      ).length;
    expect(namespaceCalls()).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(namespaceCalls()).toBe(2);
    expect(screen.getByText(/Last sync:/)).toBeInTheDocument();

    const refresh = screen.getByRole('button', { name: 'Refresh' });
    await waitFor(() => expect(refresh).toBeEnabled());
    await user.click(refresh);
    await waitFor(() => expect(namespaceCalls()).toBe(3));
  });

  it('keeps the default refresh when the settings cannot be read', async () => {
    sdk.settings.get.mockRejectedValue(new Error('denied'));
    await renderPage(sdk);
    await screen.findByText('team-a');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    // No interval was set: only the first load ran.
    expect(
      sdk.kubernetes.getResources.mock.calls.filter(
        ([a]) => (a as { resourceType: string }).resourceType === 'namespaces'
      )
    ).toHaveLength(1);
  });

  it('stops refreshing once the page is gone', async () => {
    const view = await renderPage(sdk);
    await screen.findByText('team-a');
    // The namespaces, then pods, deployments and services for the counts.
    await waitFor(() =>
      expect(sdk.kubernetes.getResources).toHaveBeenCalledTimes(4)
    );

    view.unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(sdk.kubernetes.getResources).toHaveBeenCalledTimes(4);
  });

  it('does not start refreshing when the page is gone before its settings arrive', async () => {
    let answerSettings!: (settings: unknown) => void;
    sdk.settings.get.mockImplementation(
      () => new Promise((resolve) => (answerSettings = resolve))
    );
    const view = await renderPage(sdk);
    await screen.findByText('team-a');
    await waitFor(() =>
      expect(sdk.kubernetes.getResources).toHaveBeenCalledTimes(4)
    );

    view.unmount();
    await act(async () => answerSettings({ refreshInterval: 5 }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(sdk.kubernetes.getResources).toHaveBeenCalledTimes(4);
  });
});
