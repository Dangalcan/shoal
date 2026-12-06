import React from 'react';
import { cn } from '../../lib/utils';

interface CardProps {
  children: React.ReactNode;
  className?: string;
  title?: string;
  /** A line of secondary text under the title. */
  subtitle?: string;
  headerAction?: React.ReactNode;
  icon?: React.ReactNode;
  /** Body padding: 'md' (default, 1.5rem), 'sm' (1rem) or 'none' (tables). */
  padding?: 'none' | 'sm' | 'md';
}

export function Card({
  children,
  className,
  title,
  subtitle,
  headerAction,
  icon,
  padding = 'md',
}: CardProps) {
  return (
    <div className={cn('ui-card', className)}>
      {(title || headerAction || icon) && (
        <div className="ui-card-header">
          <div className="flex items-center gap-2">
            {icon && <span className="text-slate-400">{icon}</span>}
            {title && (
              <div>
                <h3 className="ui-card-title">{title}</h3>
                {subtitle && <p className="ui-card-subtitle">{subtitle}</p>}
              </div>
            )}
          </div>
          {headerAction}
        </div>
      )}
      <div
        className={cn(
          'ui-card-content',
          padding !== 'md' && `ui-card-content--${padding}`
        )}
      >
        {children}
      </div>
    </div>
  );
}
