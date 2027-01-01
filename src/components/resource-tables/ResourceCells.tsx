import React from 'react';
import {
  Terminal,
  Eye,
  FileCode,
  RefreshCw,
  Trash2,
  SquareTerminal,
  ArrowRightLeft,
  SlidersHorizontal,
  Play,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { StatusBadge } from '../ui/StatusBadge';
import { TERMINATING } from '../../lib/resources/resource-status';

interface ActionProps {
  onDescribe?: () => void;
  onYaml?: () => void;
  onRestart?: () => void;
  onLogs?: () => void;
  onDelete?: () => void;
  onExec?: () => void;
  onForward?: () => void;
  onScale?: () => void;
  onRun?: () => void;
  showRestart?: boolean;
  showLogs?: boolean;
  showExec?: boolean;
  showForward?: boolean;
  showScale?: boolean;
  showRun?: boolean;
}

type Handler = Extract<keyof ActionProps, `on${string}`>;

interface RowAction {
  id: string;
  handler: Handler;
  /** Which kinds have it; without one, all of them. */
  flag?: Exclude<keyof ActionProps, Handler>;
  label: (name: string) => string;
  title: string;
  Icon: LucideIcon;
}

/** The buttons of a row, in order. */
const ROW_ACTIONS: RowAction[] = [
  {
    id: 'describe',
    handler: 'onDescribe',
    label: (name) => `Describe ${name}`,
    title: 'Describe Resource',
    Icon: Eye,
  },
  {
    id: 'yaml',
    handler: 'onYaml',
    label: (name) => `View YAML for ${name}`,
    title: 'View YAML',
    Icon: FileCode,
  },
  {
    id: 'restart',
    handler: 'onRestart',
    flag: 'showRestart',
    label: (name) => `Rollout restart for ${name}`,
    title: 'Rollout Restart',
    Icon: RefreshCw,
  },
  {
    id: 'run',
    handler: 'onRun',
    flag: 'showRun',
    label: (name) => `Run ${name} now`,
    title: 'Run Now',
    Icon: Play,
  },
  {
    id: 'scale',
    handler: 'onScale',
    flag: 'showScale',
    label: (name) => `Scale replicas for ${name}`,
    title: 'Scale Replicas',
    Icon: SlidersHorizontal,
  },
  {
    id: 'logs',
    handler: 'onLogs',
    flag: 'showLogs',
    label: (name) => `View logs for ${name}`,
    title: 'View Logs',
    Icon: Terminal,
  },
  {
    id: 'exec',
    handler: 'onExec',
    flag: 'showExec',
    label: (name) => `Open shell for ${name}`,
    title: 'Open Shell',
    Icon: SquareTerminal,
  },
  {
    id: 'forward',
    handler: 'onForward',
    flag: 'showForward',
    label: (name) => `Forward port for ${name}`,
    title: 'Forward Port',
    Icon: ArrowRightLeft,
  },
  {
    id: 'delete',
    handler: 'onDelete',
    label: (name) => `Delete ${name}`,
    title: 'Delete Resource',
    Icon: Trash2,
  },
];

export const NameCell: React.FC<
  {
    name: string;
    /** It is being deleted, and no other cell says so. */
    isTerminating?: boolean;
    onLogClick?: () => void;
    actions: ActionProps;
    /** Plugin-contributed action buttons rendered after the built-in ones. */
    extraActions?: React.ReactNode;
  } & React.HTMLAttributes<HTMLTableCellElement>
> = ({ name, isTerminating, onLogClick, actions, extraActions, ...props }) => {
  return (
    <td className="table-cell table-cell-name" {...props} title={name}>
      <div className="table-cell-name-content">
        {onLogClick ? (
          <button onClick={onLogClick} className="pod-name-button">
            <span className="pod-name-text">{name}</span>
            <Terminal size={14} className="pod-terminal-icon" />
          </button>
        ) : (
          <span className="pod-name-text">{name}</span>
        )}
        {isTerminating && <StatusBadge label={TERMINATING} variant="neutral" />}
        <div className="row-actions">
          {ROW_ACTIONS.map(({ id, handler, flag, label, title, Icon }) => {
            const onClick = actions[handler];
            if (!onClick || (flag && !actions[flag])) return null;
            return (
              <button
                key={id}
                onClick={onClick}
                className={`action-button action-button-${id}`}
                aria-label={label(name)}
                title={title}
              >
                <Icon size={14} />
              </button>
            );
          })}
          {extraActions}
        </div>
      </div>
    </td>
  );
};

export const TextCell: React.FC<
  {
    content: string;
    variant?: 'default' | 'mono' | 'muted';
  } & React.HTMLAttributes<HTMLTableCellElement>
> = ({ content, variant = 'default', ...props }) => {
  const variantClass =
    variant === 'mono'
      ? 'table-cell-text-mono'
      : variant === 'muted'
        ? 'table-cell-text-muted'
        : 'table-cell-text';
  return (
    <td
      className={`table-cell ${variantClass}`}
      // The column can be narrower than the text
      title={content}
      {...props}
    >
      {content}
    </td>
  );
};
