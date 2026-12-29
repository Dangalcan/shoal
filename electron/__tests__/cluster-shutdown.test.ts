import { describe, it, expect, vi } from 'vitest';
import { clusterCreationService } from '../services/cluster/cluster-creation-service';
import { settleClusters } from '../services/cluster/cluster-shutdown';
import { imageLoadService } from '../services/cluster/image-load-service';

vi.mock('../services/cluster/cluster-creation-service', () => ({
  clusterCreationService: { cancelAndWait: vi.fn() },
}));
vi.mock('../services/cluster/image-load-service', () => ({
  imageLoadService: { cancel: vi.fn() },
}));

describe('settleClusters', () => {
  it('cancels the image that is being loaded before it waits', async () => {
    let settle = () => {};
    vi.mocked(clusterCreationService.cancelAndWait).mockReturnValue(
      new Promise((resolve) => (settle = resolve))
    );
    const settled = vi.fn();
    const done = settleClusters().then(settled);

    expect(imageLoadService.cancel).toHaveBeenCalledBefore(
      vi.mocked(clusterCreationService.cancelAndWait)
    );
    await Promise.resolve();
    expect(settled).not.toHaveBeenCalled();
    settle();
    await done;
  });
});
