import { useCallback, useState } from 'react';
import { errorToast } from '../../lib/error-toast';
import { useApi } from '../../services/api-context';
import { useAsyncData } from '../../hooks/useAsyncData';
import { handleAsyncOperation } from '../../lib/async-operation-handler';
import { MIGRATION_SOURCES } from './sources';
import type {
  MigrationConversion,
  MigrationImportResult,
  MigrationSelection,
  MigrationSource,
} from '../../types';

export type MigrationStep = 'select' | 'review' | 'done';

export interface UseMigrationResult {
  currentContext: string | null;
  step: MigrationStep;
  /** The files that were converted, as picked in the dialog. */
  filePaths: string[];
  /**
   * The variable files the next conversion will use, as picked in their
   * dialog; empty when none, and always for a source without them.
   */
  variableFilePaths: string[];
  selectVariableFiles: () => Promise<void>;
  clearVariableFiles: () => void;
  conversion: MigrationConversion | null;
  converting: boolean;
  importing: boolean;
  importResult: MigrationImportResult | null;
  selectAndConvert: () => Promise<void>;
  updateManifest: (index: number, content: string) => void;
  removeManifest: (index: number) => void;
  importManifests: (projectName: string) => Promise<{ success: boolean }>;
  reset: () => void;
}

/** No usable kubectl context — getCurrentContext returns this literal. */
const NO_CONTEXT = 'None';

/**
 * The files that give values to the variables of the files of a source
 * (what Nomad takes as `-var-file`). Picked before those files, kept across
 * conversions so the next jobs can use the same ones, and tied to the source
 * they were picked for: another source never sees them.
 */
function useVariableFiles(source: MigrationSource) {
  const api = useApi();
  const [selection, setSelection] = useState<MigrationSelection | null>(null);
  const current = selection?.source === source ? selection : null;
  const variablesToken = current?.token;

  const selectVariableFiles = useCallback(async () => {
    // Each pick adds to the files of the one before.
    const selected = await api.migrationSelectVariableFiles(
      source,
      variablesToken
    );
    if (!selected.success) {
      errorToast(selected.error ?? 'Failed to open the file picker');
      return;
    }
    // A cancelled dialog leaves the files that were there.
    if (selected.data) setSelection(selected.data);
  }, [api, source, variablesToken]);

  const clearVariableFiles = useCallback(() => setSelection(null), []);

  return {
    variablesToken,
    variableFilePaths: current?.filePaths ?? [],
    selectVariableFiles,
    clearVariableFiles,
  };
}

/** Select step: pick the files of a source and convert them. */
function useConversion(source: MigrationSource) {
  const api = useApi();
  const { convertingMessage, convertedMessage } = MIGRATION_SOURCES[source];

  const [filePaths, setFilePaths] = useState<string[]>([]);
  const [conversion, setConversion] = useState<MigrationConversion | null>(
    null
  );
  const [converting, setConverting] = useState(false);
  const { variablesToken, ...variableFiles } = useVariableFiles(source);

  const selectAndConvert = useCallback(async () => {
    const selected = await api.migrationSelectFiles(source);
    if (!selected.success) {
      errorToast(selected.error ?? 'Failed to open the file picker');
      return;
    }
    const picked = selected.data;
    if (!picked) return; // dialog cancelled

    setConverting(true);
    try {
      const result = await handleAsyncOperation(
        () => api.migrationConvert(picked.token, variablesToken),
        {
          loadingMessage: convertingMessage,
          successMessage: convertedMessage,
          errorTitle: 'Conversion failed',
        }
      );
      if (result.success && result.data) {
        setFilePaths(picked.filePaths);
        setConversion(result.data);
      }
    } finally {
      setConverting(false);
    }
  }, [api, source, convertingMessage, convertedMessage, variablesToken]);

  const updateManifest = useCallback((index: number, content: string) => {
    setConversion(
      (prev) =>
        prev && {
          ...prev,
          manifests: prev.manifests.map((manifest, i) =>
            i === index ? { ...manifest, content } : manifest
          ),
        }
    );
  }, []);

  const removeManifest = useCallback((index: number) => {
    setConversion(
      (prev) =>
        prev && {
          ...prev,
          manifests: prev.manifests.filter((_, i) => i !== index),
        }
    );
  }, []);

  const clear = useCallback(() => {
    setFilePaths([]);
    setConversion(null);
  }, []);

  return {
    filePaths,
    ...variableFiles,
    conversion,
    converting,
    selectAndConvert,
    updateManifest,
    removeManifest,
    clear,
  };
}

/** Review step: save the manifests as a folder of the manifest library. */
function useManifestImport(conversion: MigrationConversion | null) {
  const api = useApi();
  const { data: currentContext } = useAsyncData<string>({
    fetchFn: () => api.getCurrentContext(),
  });
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] =
    useState<MigrationImportResult | null>(null);

  const importManifests = useCallback(
    async (projectName: string) => {
      if (!conversion || conversion.manifests.length === 0) {
        errorToast('Nothing to import');
        return { success: false };
      }
      if (!currentContext || currentContext === NO_CONTEXT) {
        errorToast(
          'No active cluster context. Create or select a cluster first.'
        );
        return { success: false };
      }

      setImporting(true);
      try {
        const result = await handleAsyncOperation(
          () =>
            api.migrationImportManifests({
              projectName,
              contextName: currentContext,
              manifests: conversion.manifests.map((manifest) => ({
                name: manifest.fileName,
                content: manifest.content,
              })),
            }),
          {
            loadingMessage: `Importing ${conversion.manifests.length} manifests...`,
            successMessage: `Imported into manifest folder "${projectName}".`,
            errorTitle: 'Import failed',
          }
        );
        if (result.success && result.data) {
          setImportResult(result.data);
        }
        return { success: result.success };
      } finally {
        setImporting(false);
      }
    },
    [api, conversion, currentContext]
  );

  const clear = useCallback(() => setImportResult(null), []);

  return { currentContext, importing, importResult, importManifests, clear };
}

/**
 * State machine for the migration wizard of one source: select the files,
 * review/edit the manifests their converter generated, then import them
 * into the manifest library as a folder.
 */
export function useMigration(source: MigrationSource): UseMigrationResult {
  const { clear: clearConversion, ...select } = useConversion(source);
  const { clear: clearImport, ...review } = useManifestImport(
    select.conversion
  );

  const step: MigrationStep = review.importResult
    ? 'done'
    : select.conversion
      ? 'review'
      : 'select';

  const reset = useCallback(() => {
    clearConversion();
    clearImport();
  }, [clearConversion, clearImport]);

  return { ...select, ...review, step, reset };
}
