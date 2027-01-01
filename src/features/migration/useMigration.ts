import { useCallback, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { toast } from 'sonner';
import { handleError } from '../../lib/error-handler';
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
  MigrationVariableValue,
} from '../../types';
import type { Result } from '../../types/result';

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
  /**
   * What was typed for the variables that the files of the conversion lack,
   * by name. Kept while those files are on the page, and nowhere else.
   */
  variableValues: Record<string, string>;
  setVariableValue: (name: string, value: string) => void;
  /** Converts the same files again, with the values typed. */
  convertAgain: () => Promise<void>;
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

const CONVERSION_FAILED = 'Conversion failed';

/** The toast of the last conversion. It outlives the page. */
let lastToast: string | number | undefined;

/**
 * Runs a conversion under one toast: loading, then what came of it. A
 * conversion that gave no manifest did not fail (its files only lack
 * values, which the page asks for), and did not succeed either.
 *
 * The toast of the conversion before goes away: a failure next to the files
 * that did convert reads as if it were about them.
 */
async function convertUnderToast(
  run: () => Promise<Result<MigrationConversion>>,
  texts: { converting: string; converted: string }
): Promise<MigrationConversion | null> {
  // Without an id, dismiss takes away the toasts of the whole app.
  if (lastToast !== undefined) toast.dismiss(lastToast);
  const id = toast.loading(texts.converting);
  lastToast = id;
  try {
    const result = await run();
    if (!result.success) {
      handleError(result.error || CONVERSION_FAILED, CONVERSION_FAILED, { id });
      return null;
    }
    if (result.data.manifests.length === 0) {
      toast.info('Nothing converted yet: values are missing', { id });
    } else {
      toast.success(texts.converted, { id });
    }
    return result.data;
  } catch (error: unknown) {
    handleError(error, CONVERSION_FAILED, { id });
    return null;
  }
}

/** The values typed, as they are sent: the ones that hold something. */
function typedValues(values: Record<string, string>): MigrationVariableValue[] {
  return Object.entries(values)
    .map(([name, value]) => ({ name, value: value.trim() }))
    .filter(({ value }) => value !== '');
}

/** The edits of the review step: a manifest changed by hand, or left out. */
function useManifestEdits(
  setConversion: Dispatch<SetStateAction<MigrationConversion | null>>
) {
  const updateManifest = useCallback(
    (index: number, content: string) => {
      setConversion(
        (prev) =>
          prev && {
            ...prev,
            manifests: prev.manifests.map((manifest, i) =>
              i === index ? { ...manifest, content } : manifest
            ),
          }
      );
    },
    [setConversion]
  );

  const removeManifest = useCallback(
    (index: number) => {
      setConversion(
        (prev) =>
          prev && {
            ...prev,
            manifests: prev.manifests.filter((_, i) => i !== index),
          }
      );
    },
    [setConversion]
  );

  return { updateManifest, removeManifest };
}

/** Select step: pick the files of a source and convert them. */
function useConversion(source: MigrationSource) {
  const api = useApi();
  const { convertingMessage, convertedMessage } = MIGRATION_SOURCES[source];

  // What was converted last: a second conversion of it needs no new pick.
  const [selection, setSelection] = useState<MigrationSelection | null>(null);
  const [conversion, setConversion] = useState<MigrationConversion | null>(
    null
  );
  const [converting, setConverting] = useState(false);
  const [variableValues, setVariableValues] = useState<Record<string, string>>(
    {}
  );
  const { variablesToken, ...variableFiles } = useVariableFiles(source);

  const convert = useCallback(
    async (picked: MigrationSelection, typed: Record<string, string>) => {
      const values = typedValues(typed);
      setConverting(true);
      try {
        const converted = await convertUnderToast(
          () =>
            values.length > 0
              ? api.migrationConvert(picked.token, variablesToken, values)
              : api.migrationConvert(picked.token, variablesToken),
          { converting: convertingMessage, converted: convertedMessage }
        );
        if (converted) {
          setSelection(picked);
          setConversion(converted);
        }
      } finally {
        setConverting(false);
      }
    },
    [api, convertingMessage, convertedMessage, variablesToken]
  );

  const selectAndConvert = useCallback(async () => {
    const selected = await api.migrationSelectFiles(source);
    if (!selected.success) {
      errorToast(selected.error ?? 'Failed to open the file picker');
      return;
    }
    const picked = selected.data;
    if (!picked) return; // dialog cancelled

    // Other files, other variables: what was typed was for the last ones.
    setVariableValues({});
    await convert(picked, {});
  }, [api, source, convert]);

  const convertAgain = useCallback(async () => {
    if (selection) await convert(selection, variableValues);
  }, [convert, selection, variableValues]);

  const setVariableValue = useCallback((name: string, value: string) => {
    setVariableValues((prev) => ({ ...prev, [name]: value }));
  }, []);

  const { updateManifest, removeManifest } = useManifestEdits(setConversion);

  const clear = useCallback(() => {
    setSelection(null);
    setConversion(null);
    setVariableValues({});
  }, []);

  return {
    filePaths: selection?.filePaths ?? [],
    ...variableFiles,
    variableValues,
    setVariableValue,
    convertAgain,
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
