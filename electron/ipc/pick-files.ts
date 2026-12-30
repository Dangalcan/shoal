/**
 * Pick Files
 *
 * The native dialog for the files the user hands to Shoal. It runs in the main
 * process, so the renderer never names a filesystem path.
 */

import { dialog } from 'electron';
import { pluginEventBus } from '../services/plugins/plugin-events';
import type { FilePicker } from '../types/file-picker';

/** Opens the dialog of a picker; null when it was cancelled. */
export async function pickFiles(picker: FilePicker): Promise<string[] | null> {
  const win = pluginEventBus.getMainWindow();
  if (!win) throw new Error('No window available');
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: picker.title,
    properties: picker.multiple
      ? ['openFile', 'multiSelections']
      : ['openFile'],
    buttonLabel: picker.buttonLabel,
    filters: [...picker.filters, { name: 'All Files', extensions: ['*'] }],
  });
  return canceled || filePaths.length === 0 ? null : filePaths;
}
