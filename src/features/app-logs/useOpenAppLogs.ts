import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApi } from '../../services/api-context';

/** Help > View Logs lives in the main process; the page is a route here. */
export function useOpenAppLogs(): void {
  const api = useApi();
  const navigate = useNavigate();

  useEffect(
    () =>
      api.onOpenAppLogs(() => {
        // Under the HashRouter navigate() returns nothing.
        void navigate('/app-logs');
      }),
    [api, navigate]
  );
}
