import React from 'react';
import { X } from 'lucide-react';

interface ModalLayoutProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  /** An icon element (a Lucide icon at size 20). */
  icon?: React.ReactNode;
  children: React.ReactNode;
  /** Buttons along the bottom (Cancel, Save). */
  footer?: React.ReactNode;
  /** Shows the close button; a plugin modal gets onClose as a prop. */
  onClose?: () => void;
}

/**
 * The inside of a plugin modal, laid out like the app's own dialogs: a
 * header with icon, title and close button, a body, and a footer. The host
 * draws the backdrop and the dialog frame around it.
 */
export function ModalLayout({
  title,
  subtitle,
  icon,
  children,
  footer,
  onClose,
}: ModalLayoutProps) {
  return (
    <div className="ui-modal">
      <div className="ui-modal__header">
        {icon && <div className="ui-modal__icon">{icon}</div>}
        <div className="ui-modal__titles">
          <h2 className="ui-modal__title">{title}</h2>
          {subtitle && <p className="ui-modal__subtitle">{subtitle}</p>}
        </div>
        {onClose && (
          <button
            type="button"
            className="ui-modal__close"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        )}
      </div>
      <div className="ui-modal__body">{children}</div>
      {footer && <div className="ui-modal__footer">{footer}</div>}
    </div>
  );
}
