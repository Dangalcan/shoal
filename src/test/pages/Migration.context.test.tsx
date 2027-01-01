import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Migration } from '../../pages/Migration';
import { ContextSwitcher } from '../../components/common/ContextSwitcher';
import { mockToast, renderInApp, screen, fireEvent, waitFor } from '../utils';
import { createMockElectronAPI } from '../utils/mocks';
import type { Result } from '../../types/result';

/**
 * The sidebar can change the active context while the converted files are on
 * the page, and the page says to do it when there is none.
 */
describe('Migrate when the active context changes', () => {
  let api: ReturnType<typeof createMockElectronAPI>;

  /** The page with files converted, beside the menu of the sidebar. */
  const converted = async (current: Result<string>) => {
    api.getCurrentContext.mockResolvedValue(current);
    await renderInApp(
      <>
        <ContextSwitcher />
        <Migration />
      </>,
      { api }
    );
    fireEvent.click(await screen.findByText('Select compose file'));
    await screen.findByRole('button', { name: /^Import 1 manifests/ });
  };
  const importAll = () =>
    fireEvent.click(
      screen.getByRole('button', { name: /^Import 1 manifests/ })
    );
  const choose = async (context: string) => {
    fireEvent.click(await screen.findByTitle(/switch the active context/i));
    fireEvent.click(await screen.findByRole('button', { name: context }));
    await waitFor(() =>
      expect(api.switchContext).toHaveBeenCalledWith(context)
    );
  };

  beforeEach(() => {
    vi.clearAllMocks();
    api = createMockElectronAPI({
      getClusters: vi
        .fn()
        .mockResolvedValue({ success: true, data: ['kind-dev', 'kind-prod'] }),
      switchContext: vi.fn(async (context: string) => {
        api.getCurrentContext.mockResolvedValue({
          success: true,
          data: context,
        });
        return { success: true as const, data: true };
      }),
      migrationConvert: vi.fn().mockResolvedValue({
        success: true,
        data: {
          source: 'compose',
          manifests: [
            {
              fileName: 'web.yaml',
              kind: 'Deployment',
              name: 'web',
              content: 'kind: Deployment',
            },
          ],
          warnings: [],
          locallyBuiltImages: [],
        },
      }),
    });
  });

  it('imports once a context is chosen, as the notification says', async () => {
    await converted({
      success: false,
      error: 'kubectl: error: current-context is not set',
    });
    importAll();
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(
        expect.stringMatching(/create or select a cluster first/i)
      )
    );
    expect(api.migrationImportManifests).not.toHaveBeenCalled();

    await choose('kind-dev');
    await screen.findByText('kind-dev', { selector: 'code' });
    importAll();

    await waitFor(() =>
      expect(api.migrationImportManifests).toHaveBeenCalledWith(
        expect.objectContaining({ contextName: 'kind-dev' })
      )
    );
  });

  it('saves for the context that is active now, not when the page opened', async () => {
    await converted({ success: true, data: 'kind-prod' });

    await choose('kind-dev');
    await screen.findByText('kind-dev', { selector: 'code' });
    importAll();

    await waitFor(() =>
      expect(api.migrationImportManifests).toHaveBeenCalledWith(
        expect.objectContaining({ contextName: 'kind-dev' })
      )
    );
  });
});
