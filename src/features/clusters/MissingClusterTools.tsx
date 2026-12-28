import { ToolMissingPanel } from '../../components/common/ToolMissingPanel';
import { TOOL_INSTALL_URLS, useToolStatus } from '../../hooks/useToolStatus';
import { useApi } from '../../services/api-context';

/**
 * What is missing to create a cluster: kind and k3d need their own CLI plus a
 * running Docker engine.
 */
export function MissingClusterTools({
  provider,
  providerTool,
}: {
  provider: string;
  providerTool: ReturnType<typeof useToolStatus>;
}) {
  const api = useApi();
  const docker = useToolStatus('docker');
  const dockerUnavailable =
    !docker.checking &&
    docker.status !== null &&
    !(docker.status.installed && docker.status.running);
  const openInstallDocs = (tool: string) => {
    const url = TOOL_INSTALL_URLS[tool];
    if (url) void api.openExternal(url);
  };

  return (
    <>
      {providerTool.missing && (
        <ToolMissingPanel
          compact
          title={`${provider} not found`}
          description={
            <p>
              Creating a {provider} cluster needs the <code>{provider}</code>{' '}
              CLI on your PATH.
            </p>
          }
          onOpenInstallDocs={() => openInstallDocs(provider)}
          onRecheck={providerTool.recheck}
        />
      )}

      {dockerUnavailable && (
        <ToolMissingPanel
          compact
          title={
            docker.status?.installed
              ? 'Docker is not running'
              : 'Docker not found'
          }
          description={
            <p>
              {provider} runs the cluster nodes as Docker containers.{' '}
              {docker.status?.installed
                ? 'Start Docker Desktop (or the Docker service) and check again.'
                : 'Install Docker and make sure it is running.'}
            </p>
          }
          onOpenInstallDocs={() => openInstallDocs('docker')}
          onRecheck={docker.recheck}
        />
      )}
    </>
  );
}
