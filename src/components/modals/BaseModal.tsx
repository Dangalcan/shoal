import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';
import { useCloseOnEscape } from '../../hooks/useCloseOnEscape';
import { useDialogFocus } from '../../hooks/useDialogFocus';

/**
 * Props for the BaseModal component.
 */
export interface BaseModalProps {
  /** Whether the modal is currently visible */
  isOpen: boolean;
  /** Callback function to handle closing the modal (e.g., state updater) */
  onClose: () => void;
  /** Main title displayed in the modal header; empty when the content has it */
  title: string;
  /** Id of the element that names the dialog, when it is not the title */
  labelledBy?: string;
  /** Id of the element read after the name when the dialog opens */
  describedBy?: string;
  /** Optional subtitle text displayed below the title */
  subtitle?: string;
  /** Optional icon component to display next to the title */
  icon?: React.ReactNode;
  /** Optional elements to display in the header action area (e.g., buttons) */
  headerActions?: React.ReactNode;
  /** Optional elements to display in the footer */
  footer?: React.ReactNode;
  /** Custom CSS class name for the modal container */
  className?: string;
  /** Modal content */
  children: React.ReactNode;
  /** specific width for the modal */
  width?: string | number;
  /** specific max-width for the modal */
  maxWidth?: string | number;
  /** Data attributes forwarded to the container (`data-testid` and the like) */
  [dataAttribute: `data-${string}`]: string | undefined;
}

/**
 * A reusable modal component with consistent styling and behavior.
 * Handles backdrop clicks and Escape key press for closing, and keeps the
 * keyboard in the dialog while it is open.
 *
 * @example
 * <BaseModal
 *   isOpen={isOpen}
 *   onClose={() => setIsOpen(false)}
 *   title="My Modal"
 * >
 *   <p>Modal content</p>
 * </BaseModal>
 */
export function BaseModal({ isOpen, ...props }: BaseModalProps) {
  return isOpen ? <OpenModal {...props} /> : null;
}

/** Keeps Tab in the dialog: it takes the focus on the way out. */
function FocusGuard({ onFocus }: { onFocus: () => void }) {
  return (
    <span
      tabIndex={0}
      aria-hidden="true"
      onFocus={onFocus}
      style={{ position: 'fixed', outline: 'none' }}
    />
  );
}

function OpenModal({
  onClose,
  title,
  labelledBy,
  describedBy,
  subtitle,
  icon,
  headerActions,
  footer,
  className = '',
  children,
  width,
  maxWidth,
  ...props
}: Omit<BaseModalProps, 'isOpen'>) {
  // Unique per modal instance, so aria-labelledby points at this title even
  // when two modals are mounted.
  const titleId = useId();

  useCloseOnEscape(true, onClose);
  const { dialogRef, focusFirst, focusLast } = useDialogFocus();

  useEffect(() => {
    document.body.style.overflow = 'hidden'; // Prevent background scrolling
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, []);

  // A click is of the backdrop too when the button went down in the dialog and
  // up outside, as when selecting text: that one does not close.
  const pressedInside = useRef(false);
  const handleMouseDown = (e: React.MouseEvent) => {
    pressedInside.current = e.target !== e.currentTarget;
  };
  const handleBackdropClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget && !pressedInside.current) onClose();
  };

  const style = {
    outline: 'none', // The dialog takes the focus itself, and shows no ring.
    ...(width ? { width } : {}),
    ...(maxWidth ? { maxWidth } : {}),
  };

  return (
    <div
      className="base-modal-overlay"
      onMouseDown={handleMouseDown}
      onClick={handleBackdropClick}
    >
      <FocusGuard onFocus={focusLast} />
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`base-modal-container ${className}`}
        style={style}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy ?? titleId}
        aria-describedby={describedBy}
        {...props}
      >
        {/* Header */}
        <div className="base-modal-header">
          <div className="base-modal-header-content">
            {icon && <div className="base-modal-header-icon">{icon}</div>}
            <div className="base-modal-title-group">
              {title && (
                <h3 id={titleId} className="base-modal-title">
                  {title}
                </h3>
              )}
              {subtitle && <p className="base-modal-subtitle">{subtitle}</p>}
            </div>
          </div>

          <div className="base-modal-header-actions">
            {headerActions}
            <button
              onClick={onClose}
              className="base-modal-close-button"
              aria-label="Close modal"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="base-modal-content">{children}</div>

        {/* Footer */}
        {footer && <div className="base-modal-footer">{footer}</div>}
      </div>
      <FocusGuard onFocus={focusFirst} />
    </div>
  );
}
