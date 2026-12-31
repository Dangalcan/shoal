import { useEffect, useRef } from 'react';
import { useApi } from '../../../services/api-context';
import type { IngressAddress } from '../../../lib/resources/ingress-addresses';

/** So that the list does not come up while the mouse only crosses the table. */
const OPEN_DELAY_MS = 150;
/** Time to come back to the list when the mouse leaves it for a moment. */
const CLOSE_DELAY_MS = 250;

interface AddressCellProps {
  name: string;
  addresses: IngressAddress[];
  style: React.CSSProperties;
}

/**
 * The addresses of an Ingress, which open in the browser. A column is narrow
 * for several, so the mouse or the keyboard over the cell brings up the list of
 * all of them.
 *
 * The list is inside the cell, for the mouse and the Tab key to go from one to
 * the other, and in the top layer (`popover`), where the cell does not cut it.
 */
export function AddressCell({ name, addresses, style }: AddressCellProps) {
  const cell = useRef<HTMLTableCellElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const isOpen = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const toggle = (open: boolean) => {
    clearTimeout(timer.current);
    // One address is all in the cell
    if (!list.current || isOpen.current === open) return;
    isOpen.current = open;
    list.current.togglePopover(open);
  };
  const toggleIn = (delay: number, open: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => toggle(open), delay);
  };
  /** Whether somebody is in the cell with the keyboard. */
  const hasKeyboardFocus = () =>
    cell.current?.querySelector(':focus-visible') != null;

  const firstLink = addresses.findIndex(({ url }) => url !== undefined);
  const several = addresses.length > 1;

  return (
    <td
      ref={cell}
      className="table-cell table-cell-text-mono address-cell"
      style={style}
      onMouseEnter={() => toggleIn(OPEN_DELAY_MS, true)}
      onMouseLeave={() => {
        if (hasKeyboardFocus()) clearTimeout(timer.current);
        else toggleIn(CLOSE_DELAY_MS, false);
      }}
      onFocus={() => toggle(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) toggle(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !isOpen.current) return;
        event.stopPropagation();
        // Not left on a link that is not seen any more
        if (list.current?.contains(document.activeElement)) {
          cell.current?.querySelector<HTMLElement>('a[href]')?.focus();
        }
        toggle(false);
      }}
    >
      {addresses.map((item, index) => (
        <span key={item.address}>
          {index > 0 && ', '}
          {/* The others are reached in the list */}
          <AddressLink
            {...item}
            title={several ? undefined : item.url}
            tabIndex={index === firstLink ? 0 : -1}
          />
        </span>
      ))}
      {several && (
        <ul
          ref={list}
          popover="manual"
          className="address-cell-list"
          aria-label={`Addresses of ${name}`}
        >
          {addresses.map((item, index) => (
            <li key={item.address}>
              <AddressLink
                {...item}
                title={item.url}
                tabIndex={index === firstLink ? -1 : 0}
              />
            </li>
          ))}
        </ul>
      )}
    </td>
  );
}

interface AddressLinkProps extends IngressAddress {
  title?: string;
  tabIndex: number;
}

function AddressLink({ address, url, title, tabIndex }: AddressLinkProps) {
  const api = useApi();
  if (url === undefined) return <>{address}</>;
  return (
    <a
      className="address-link"
      href={url}
      title={title}
      tabIndex={tabIndex}
      onClick={(event) => {
        event.preventDefault();
        void api.openExternal(url);
      }}
    >
      {address}
    </a>
  );
}
