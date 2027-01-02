import { useCallback, useState } from 'react';
import { errorToast } from '../../lib/error-toast';
import { useApi } from '../../services/api-context';
import type { MigrationSelection, MigrationSource } from '../../types';

/** The variable files of single files, by the index of the file they are for. */
export type OwnVariableFiles = Record<number, MigrationSelection>;

export const NO_OWN_FILES: OwnVariableFiles = {};

/**
 * The variable files that one file of the conversion has of its own, after
 * the ones for all of them. They go with the files that were converted:
 * other files start without any.
 */
export function useOwnVariableFiles(source: MigrationSource) {
  const api = useApi();
  const [own, setOwn] = useState(NO_OWN_FILES);

  const selectOwnVariableFiles = useCallback(
    async (file: number) => {
      // Each pick adds to the files of the one before.
      const selected = await api.migrationSelectVariableFiles(
        source,
        own[file]?.token
      );
      if (!selected.success) {
        errorToast(selected.error ?? 'Failed to open the file picker');
        return;
      }
      const picked = selected.data;
      // A cancelled dialog leaves the files that were there.
      if (picked) setOwn((prev) => ({ ...prev, [file]: picked }));
    },
    [api, source, own]
  );

  const clearOwnVariableFiles = useCallback((file: number) => {
    setOwn((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(([index]) => Number(index) !== file)
      )
    );
  }, []);

  const clearAll = useCallback(() => setOwn(NO_OWN_FILES), []);

  return { own, selectOwnVariableFiles, clearOwnVariableFiles, clearAll };
}
