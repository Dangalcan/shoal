import { errorToast } from '../../lib/error-toast';
import { useApi } from '../../services/api-context';
import { useAsyncData } from '../../hooks/useAsyncData';
import { buildIssueUrl } from '../../lib/error-reporting';
import type { AppInfo } from '../../types.d';

/** What the About card and the Application logs page both offer. */
export function useSupportActions() {
  const api = useApi();
  const { data: info } = useAsyncData<AppInfo>({
    fetchFn: () => api.getAppInfo(),
    errorTitle: 'Failed to load app information',
  });

  const openLogsFolder = async () => {
    const result = await api.openLogsFolder();
    if (!result.success) {
      errorToast('Could not open the logs folder', {
        description: result.error,
      });
    }
  };

  const reportProblem = () => {
    void api.openExternal(buildIssueUrl(info));
  };

  return { info, openLogsFolder, reportProblem };
}
