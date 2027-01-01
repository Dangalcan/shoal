import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Toaster } from 'sonner';

/**
 * Tells sonner that the pointer is no longer over the notifications.
 *
 * They all wait while it is, and sonner knows that it has left by a
 * `mouseleave`. The browser sends none when the notification under the pointer
 * goes away, closed with its button for instance, and the others stayed until
 * the pointer passed over them again.
 */
function endHover({ target }: MouseEvent) {
  const list = document.querySelector('[data-sonner-toaster]');
  if (
    !list?.querySelector('[data-expanded="true"]') ||
    list.contains(target as Node) ||
    // The keyboard opened them, or is on one.
    list.contains(document.activeElement)
  ) {
    return;
  }
  // React makes its `mouseleave` out of this one.
  list.dispatchEvent(
    new MouseEvent('mouseout', { bubbles: true, relatedTarget: target })
  );
}

/**
 * The notifications of the app, at the bottom right. How far from the bottom is
 * in Notifications.scss: it depends on the dialog that is open, and CSS only
 * finds one that comes before in the document, so they are the last thing in it.
 */
export function Notifications() {
  useEffect(() => {
    document.addEventListener('mouseover', endHover);
    return () => document.removeEventListener('mouseover', endHover);
  }, []);
  return createPortal(
    <Toaster
      position="bottom-right"
      closeButton
      richColors
      toastOptions={{
        // The reasons of kubectl are one per line.
        classNames: { description: 'notification__description' },
      }}
    />,
    document.body
  );
}
