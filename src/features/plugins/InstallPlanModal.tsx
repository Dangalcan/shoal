import type {
  PlannedPlugin,
  PluginInstallPlan,
} from '../../../electron/types/plugin-types';
import { ConfirmModal } from '../../components/modals/ConfirmModal';
import { permissionText } from './permission-labels';

function PlannedPluginItem({ plugin }: { plugin: PlannedPlugin }) {
  const { name, version, installedVersion, neededBy, permissions } = plugin;
  return (
    <li className="install-plan__plugin">
      <strong className="install-plan__name">{name}</strong>{' '}
      <span className="install-plan__version">
        {installedVersion
          ? `updated from v${installedVersion} to v${version}`
          : `v${version}`}
      </span>
      {neededBy.length > 0 && (
        <p className="install-plan__note">Needed by {neededBy.join(', ')}</p>
      )}
      {permissions.length === 0 ? (
        <p className="install-plan__note">It asks for no permissions</p>
      ) : (
        <ul className="install-plan__permissions" aria-label="Permissions">
          {permissions.map((permission) => {
            const { label, description } = permissionText(permission);
            return (
              <li key={permission}>
                <strong>{label}</strong>
                {description && `: ${description}`}
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

/**
 * Asks before a plugin of the marketplace brings others with it: which ones,
 * who needs them and what each can do.
 */
export function InstallPlanModal({
  plan,
  onAnswer,
}: {
  plan: PluginInstallPlan;
  onAnswer: (accepted: boolean) => void;
}) {
  // They come in the order they are installed; the one that was asked for is
  // the one the user knows.
  const [asked, ...needed] = [...plan.plugins].reverse();
  if (!asked) return null;
  const verb = asked.installedVersion ? 'Update' : 'Install';
  return (
    <ConfirmModal
      isOpen
      onClose={() => onAnswer(false)}
      onConfirm={() => onAnswer(true)}
      title={`${verb} ${asked.name} and what it needs?`}
      message={`${asked.name} does not work without other plugins. All of these will be installed:`}
      confirmLabel={`${verb} ${plan.plugins.length} plugins`}
      variant="info"
    >
      <ul className="install-plan">
        {[asked, ...needed].map((plugin) => (
          <PlannedPluginItem key={plugin.id} plugin={plugin} />
        ))}
      </ul>
    </ConfirmModal>
  );
}
