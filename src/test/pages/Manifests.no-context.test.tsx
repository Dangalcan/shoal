import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderInApp, screen, fireEvent, waitFor } from '../utils';
import { createMockElectronAPI } from '../utils/mocks';
import { Manifests } from '../../pages/Manifests';

describe('Manifests with no active context', () => {
  let api: ReturnType<typeof createMockElectronAPI>;

  beforeEach(() => {
    api = createMockElectronAPI({
      getCurrentContext: vi.fn().mockResolvedValue({
        success: false,
        error: 'kubectl: error: current-context is not set',
      }),
      getManifests: vi.fn().mockResolvedValue({
        success: true,
        data: [
          {
            id: 7,
            name: 'web',
            cluster_context: 'kind-dev',
            content: 'kind: Pod',
            folder_id: null,
            created_at: '2026-10-01 10:00:00',
            updated_at: '2026-10-01 10:00:00',
          },
        ],
      }),
    });
  });

  it('keeps the context of a manifest that is edited', async () => {
    await renderInApp(<Manifests />, { api });
    fireEvent.click(await screen.findByTitle('Edit Manifest'));
    fireEvent.change(screen.getByLabelText('YAML Configuration'), {
      target: { value: 'kind: Service' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Update Manifest' }));

    await waitFor(() =>
      expect(api.saveManifest).toHaveBeenCalledWith({
        id: 7,
        name: 'web',
        content: 'kind: Service',
        cluster_context: 'kind-dev',
      })
    );
  });
});
