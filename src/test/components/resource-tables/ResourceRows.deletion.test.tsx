import { describe, expect, it, vi } from 'vitest';
import { renderInApp, screen } from '../../utils';
import { ResourceRow } from '../../../components/resource-tables/ResourceRows';
import type { ResourceType } from '../../../lib/resources/resource-definitions';

/**
 * The cluster goes on with a deletion after Shoal has asked for it, so each row
 * that is going says so, once: in its Status cell or beside its name.
 */

const DELETED = '2026-12-31T00:00:00Z';

async function renderRow(
  activeTab: ResourceType,
  visibleColumns: string[],
  item: { deletionTimestamp?: string; phase?: string }
) {
  await renderInApp(
    <table>
      <tbody>
        <ResourceRow
          item={{
            metadata: {
              name: 'web',
              creationTimestamp: '2026-12-30T00:00:00Z',
              deletionTimestamp: item.deletionTimestamp,
            },
            status: { phase: item.phase },
          }}
          activeTab={activeTab}
          visibleColumns={visibleColumns}
          getColumnWidth={() => 100}
          onDescribe={vi.fn()}
          onYaml={vi.fn()}
          onDelete={vi.fn()}
          onPluginAction={vi.fn()}
        />
      </tbody>
    </table>
  );
}

/** The cells that say it, by their column. */
const saidIn = (columns: string[]) =>
  screen
    .queryAllByText('Terminating')
    .map((text) => columns[text.closest('td')!.cellIndex]);

describe('a row that is being deleted', () => {
  it.each<[string, ResourceType, string[], string | undefined, string[]]>([
    ['a pod', 'pods', ['name', 'status'], 'Running', ['status']],
    ['its Status is hidden', 'pods', ['name', 'age'], 'Running', ['name']],
    // As kubectl, which gives it the status it had
    ['a pod that had ended', 'pods', ['name', 'status'], 'Succeeded', ['name']],
    ['a kind without one', 'services', ['name', 'age'], undefined, ['name']],
  ])('says it: %s', async (_case, kind, columns, phase, expected) => {
    await renderRow(kind, columns, { deletionTimestamp: DELETED, phase });
    expect(saidIn(columns)).toEqual(expected);
  });

  it('says nothing in any other row', async () => {
    await renderRow('services', ['name', 'age'], {});
    expect(screen.queryByText('Terminating')).not.toBeInTheDocument();
  });
});
