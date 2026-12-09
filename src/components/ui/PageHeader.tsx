import React from 'react';
import { cn } from '../../lib/utils';
import { toneClass, type Tone } from './tone';

interface PageHeaderProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** An icon element (e.g. a Lucide icon at size 20), shown in a tile. */
  icon?: React.ReactNode;
  /** Colour of the icon tile: the one place a plugin shows its own colour. */
  tone?: Tone;
  /** Buttons on the right (Refresh, Create, ...). */
  actions?: React.ReactNode;
  /** A smaller title, for tool pages that need the room (log viewer). */
  compact?: boolean;
  /** Content under the title row: tabs, a toolbar, filters. */
  children?: React.ReactNode;
  className?: string;
}

/** The page title block, matching the Dashboard's. */
export function PageHeader({
  title,
  subtitle,
  icon,
  tone = 'primary',
  actions,
  compact,
  children,
  className,
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        'ui-page-header',
        compact && 'ui-page-header--compact',
        className
      )}
    >
      <div className="ui-page-header__row">
        {icon && (
          <div className={cn('ui-page-header__icon', toneClass(tone))}>
            {icon}
          </div>
        )}
        <div className="ui-page-header__text">
          <h1 className="ui-page-header__title">{title}</h1>
          {subtitle && <p className="ui-page-header__subtitle">{subtitle}</p>}
        </div>
        {actions && <div className="ui-page-header__actions">{actions}</div>}
      </div>
      {children && <div className="ui-page-header__body">{children}</div>}
    </header>
  );
}
