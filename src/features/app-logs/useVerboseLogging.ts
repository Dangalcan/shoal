import { useEffect, useState } from 'react';
import { errorToast } from '../../lib/error-toast';
import { useApi } from '../../services/api-context';

/**
 * Whether the log also has debug entries. The main process keeps the answer,
 * and forgets it when Shoal closes.
 */
export function useVerboseLogging() {
  const api = useApi();
  const [verbose, setVerbose] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .getVerboseLogging()
      .then((result) => {
        if (active && result.success) setVerbose(result.data);
      })
      .catch(() => {
        // Shown as off, as it is unless someone turned it on.
      });
    return () => {
      active = false;
    };
  }, [api]);

  const changeVerbose = async (enabled: boolean) => {
    const result = await api.setVerboseLogging(enabled);
    if (result.success) setVerbose(enabled);
    else {
      errorToast('Could not change verbose logging', {
        description: result.error,
      });
    }
  };

  return { verbose, setVerbose: changeVerbose };
}
