import { describe, it, expect, afterEach } from 'vitest';
import { render, screen } from '../../../utils';
import {
  RestartsCell,
  PodIPCell,
  NodeNameCell,
  NominatedNodeCell,
  ReadinessGatesCell,
} from '../../../../components/resource-tables/cell-renderers/PodCells';
import { mockPods } from '../../../fixtures/resources';

describe('PodCells', () => {
  const style = { width: '100px' };
  const mockPod = mockPods[0]!;

  it('RestartsCell renders restart count', () => {
    render(
      <table>
        <tbody>
          <tr>
            <RestartsCell resource={mockPod as any} style={style} />
          </tr>
        </tbody>
      </table>
    );
    expect(screen.getByText('5')).toBeInTheDocument();
  });

  it('PodIPCell renders IP', () => {
    render(
      <table>
        <tbody>
          <tr>
            <PodIPCell resource={mockPod as any} style={style} />
          </tr>
        </tbody>
      </table>
    );
    expect(screen.getByText('10.0.0.1')).toBeInTheDocument();
  });

  it('NodeNameCell renders node name', () => {
    render(
      <table>
        <tbody>
          <tr>
            <NodeNameCell resource={mockPod as any} style={style} />
          </tr>
        </tbody>
      </table>
    );
    expect(screen.getByText('node-A')).toBeInTheDocument();
  });

  const empty = {
    metadata: { name: 'p', creationTimestamp: '2026-01-01T00:00:00Z' },
  } as any;

  it('RestartsCell counts a container without restartCount as 0', () => {
    const pod = {
      ...empty,
      status: {
        phase: 'Running',
        containerStatuses: [{ name: 'app', restartCount: 3 }, { name: 'side' }],
      },
    };
    render(
      <table>
        <tbody>
          <tr>
            <RestartsCell resource={pod} style={style} />
          </tr>
        </tbody>
      </table>
    );
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('RestartsCell shows 0 when status is missing', () => {
    render(
      <table>
        <tbody>
          <tr>
            <RestartsCell resource={empty} style={style} />
          </tr>
        </tbody>
      </table>
    );
    expect(screen.getByText('0')).toBeInTheDocument();
  });

  describe('RestartsCell last restart time', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const renderRestarts = (pod: unknown) =>
      render(
        <table>
          <tbody>
            <tr>
              <RestartsCell resource={pod as any} style={style} />
            </tr>
          </tbody>
        </table>
      );

    it('shows how long ago the latest restart was, from the later container', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-26T12:01:30Z'));
      renderRestarts({
        ...empty,
        status: {
          phase: 'Running',
          containerStatuses: [
            {
              name: 'b',
              restartCount: 1,
              lastState: {
                terminated: { finishedAt: '2026-12-26T12:00:40Z' },
              },
            },
            {
              name: 'a',
              restartCount: 3,
              lastState: {
                terminated: { finishedAt: '2026-12-26T12:00:00Z' },
              },
            },
          ],
        },
      });
      expect(screen.getByText('4 (50s ago)')).toBeInTheDocument();
      expect(
        screen.getByTitle(new Date('2026-12-26T12:00:40Z').toLocaleString())
      ).toBeInTheDocument();
    });

    it('shows the count alone when restarts have no lastState time', () => {
      renderRestarts({
        ...empty,
        status: {
          phase: 'Running',
          containerStatuses: [{ name: 'a', restartCount: 2 }],
        },
      });
      expect(screen.getByText('2')).toBeInTheDocument();
    });

    it('shows 0 alone when there are no restarts', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-26T12:01:30Z'));
      renderRestarts({
        ...empty,
        status: {
          phase: 'Running',
          containerStatuses: [
            {
              name: 'a',
              restartCount: 0,
              lastState: {
                terminated: { finishedAt: '2026-12-26T12:00:40Z' },
              },
            },
          ],
        },
      });
      expect(screen.getByText('0')).toBeInTheDocument();
    });
  });

  it('PodIPCell and NodeNameCell fall back to <none>', () => {
    const { unmount } = render(
      <table>
        <tbody>
          <tr>
            <PodIPCell resource={empty} style={style} />
          </tr>
        </tbody>
      </table>
    );
    expect(screen.getByText('<none>')).toBeInTheDocument();
    unmount();
    render(
      <table>
        <tbody>
          <tr>
            <NodeNameCell resource={empty} style={style} />
          </tr>
        </tbody>
      </table>
    );
    expect(screen.getByText('<none>')).toBeInTheDocument();
  });

  it('NominatedNodeCell renders the nominated node or <none>', () => {
    const withNode = {
      ...empty,
      status: { phase: 'Pending', nominatedNodeName: 'node-2' },
    };
    const { unmount } = render(
      <table>
        <tbody>
          <tr>
            <NominatedNodeCell resource={withNode} style={style} />
          </tr>
        </tbody>
      </table>
    );
    expect(screen.getByText('node-2')).toBeInTheDocument();
    unmount();
    render(
      <table>
        <tbody>
          <tr>
            <NominatedNodeCell resource={empty} style={style} />
          </tr>
        </tbody>
      </table>
    );
    expect(screen.getByText('<none>')).toBeInTheDocument();
  });

  it('ReadinessGatesCell lists gate types or <none>', () => {
    const withGates = {
      ...empty,
      spec: {
        containers: [],
        readinessGates: [
          { conditionType: 'www/ready' },
          { conditionType: 'db/ready' },
        ],
      },
    };
    const { unmount } = render(
      <table>
        <tbody>
          <tr>
            <ReadinessGatesCell resource={withGates} style={style} />
          </tr>
        </tbody>
      </table>
    );
    expect(screen.getByText('www/ready, db/ready')).toBeInTheDocument();
    unmount();
    render(
      <table>
        <tbody>
          <tr>
            <ReadinessGatesCell resource={empty} style={style} />
          </tr>
        </tbody>
      </table>
    );
    expect(screen.getByText('<none>')).toBeInTheDocument();
  });
});
