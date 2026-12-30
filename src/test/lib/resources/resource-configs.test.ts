// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { RESOURCE_CONFIGS } from '../../../lib/resources/resource-configs';

/**
 * The columns of each table are written by hand as plain strings. A typo in
 * `defaultVisibleColumns` hides that column from everyone and fails nowhere.
 */
describe('RESOURCE_CONFIGS', () => {
  it('has one entry for each kind', () => {
    const ids = RESOURCE_CONFIGS.map((config) => config.id);

    expect(ids).toEqual([...new Set(ids)]);
  });

  it.each(RESOURCE_CONFIGS)(
    '$id opens with columns that exist, each of them once',
    ({ columns, defaultVisibleColumns }) => {
      const ids = columns.map((column) => column.id);

      expect(ids).toEqual([...new Set(ids)]);
      expect(ids).toEqual(expect.arrayContaining(defaultVisibleColumns));
      expect(defaultVisibleColumns).toEqual([
        ...new Set(defaultVisibleColumns),
      ]);
    }
  );
});
