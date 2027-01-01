import { useEffect } from 'react';
import { toast } from 'sonner';
import { useApi } from '../../services/api-context';

/**
 * Says that a tunnel closed by itself (its pod was deleted, the connection
 * dropped), on any page: a tunnel is started from the page of a cluster and
 * used from outside Shoal.
 */
export function usePortForwardNotice(): void {
  const api = useApi();

  useEffect(
    () =>
      api.onPortForwardClosed((info, closeError) => {
        toast.warning(
          `Port forward ${info.resourceType}/${info.resourceName} ` +
            `(localhost:${info.localPort}) closed` +
            (closeError ? `: ${closeError}` : '')
        );
      }),
    [api]
  );
}
