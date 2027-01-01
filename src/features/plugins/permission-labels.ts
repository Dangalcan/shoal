import {
  isPluginPermission,
  type PluginPermission,
} from '../../../electron/shared/plugin-permissions';

/** What a permission lets a plugin do, for the user. */
interface PermissionText {
  label: string;
  description: string;
}

const PERMISSION_LABELS: Record<PluginPermission, PermissionText> = {
  kubernetes: {
    label: 'Read the cluster',
    description:
      'List and read resources, logs, metrics and events (Secrets without their data)',
  },
  'kubernetes:write': {
    label: 'Change the cluster',
    description:
      'Create, update and delete resources, apply manifests, run commands in pods',
  },
  helm: {
    label: 'Helm',
    description:
      'Install, upgrade, roll back and uninstall releases, manage repositories',
  },
  secrets: {
    label: 'Secret data',
    description: 'Read the contents of Secrets',
  },
  ui: {
    label: 'UI Extensions',
    description: 'Add sidebar items, pages, modals and notifications',
  },
  storage: {
    label: 'Local Storage',
    description: 'Store persistent data on this machine',
  },
  clipboard: {
    label: 'Clipboard',
    description: 'Copy text to your clipboard (never read it)',
  },
  downloads: {
    label: 'Save files',
    description: 'Save files it builds, after asking you where',
  },
};

/** One of a later Shoal has no text here: its name is what there is to show. */
export const permissionText = (permission: string): PermissionText =>
  isPluginPermission(permission)
    ? PERMISSION_LABELS[permission]
    : { label: permission, description: '' };
