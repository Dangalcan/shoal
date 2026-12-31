import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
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
 * all of them. It comes up for one too when the buttons of the row are over it.
 *
 * The list is inside the cell, for the mouse and the Tab key to go from one to
 * the other, and in the top layer (`popover`), where the cell does not cut it.
 */
export function AddressCell({ name, addresses, style }: AddressCellProps) {
  const cell = useRef<HTMLTableCellElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const firstLink = addresses.findIndex(({ url }) => url !== undefined);
  const several = addresses.length > 1;

  const toggle = (open: boolean) => {
    clearTimeout(timer.current);
    setIsOpen(open);
  };
  const toggleIn = (delay: number, open: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => toggle(open), delay);
  };
  /** Whether somebody is in the cell with the keyboard. */
  const hasKeyboardFocus = () =>
    cell.current?.querySelector(':focus-visible') != null;

  useMouseOver(cell, list, several, (over) => {
    if (over) toggleIn(OPEN_DELAY_MS, true);
    else if (hasKeyboardFocus()) clearTimeout(timer.current);
    else toggleIn(CLOSE_DELAY_MS, false);
  });

  return (
    <td
      ref={cell}
      className="table-cell table-cell-text-mono address-cell"
      style={style}
      onFocus={() => {
        if (several) toggle(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) toggle(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !isOpen) return;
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
      {isOpen && (
        <AddressList
          ref={list}
          name={name}
          addresses={addresses}
          firstLink={firstLink}
        />
      )}
    </td>
  );
}

interface AddressListProps extends Pick<
  AddressCellProps,
  'name' | 'addresses'
> {
  ref: React.RefObject<HTMLUListElement | null>;
  /** The one that the Tab key has already been to, in the cell. */
  firstLink: number;
}

function AddressList({ ref, name, addresses, firstLink }: AddressListProps) {
  useLayoutEffect(() => ref.current?.showPopover(), [ref]);
  return (
    <ul
      ref={ref}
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
  );
}

/**
 * Says when the mouse comes to a cell whose list has to be seen, and when it
 * leaves both.
 *
 * It listens in the row, because the buttons of the row can come up over the
 * cell. The mouse is then in a button and not in the cell, with the addresses
 * still under it.
 */
function useMouseOver(
  cell: React.RefObject<HTMLTableCellElement | null>,
  list: React.RefObject<HTMLUListElement | null>,
  several: boolean,
  onChange: (over: boolean) => void
) {
  const wasOver = useRef(false);
  const isOver = ({ target, clientX, clientY }: MouseEvent) => {
    if (list.current?.contains(target as Node)) return true;
    // One address is all in the cell when nothing is over it
    if (cell.current?.contains(target as Node)) return several;
    const box = cell.current?.getBoundingClientRect();
    return (
      box !== undefined &&
      box.left <= clientX &&
      clientX < box.right &&
      box.top <= clientY &&
      clientY < box.bottom
    );
  };
  const onMouse = useEffectEvent((event: MouseEvent) => {
    const over = event.type !== 'mouseleave' && isOver(event);
    if (over === wasOver.current) return;
    wasOver.current = over;
    onChange(over);
  });

  useEffect(() => {
    const row = cell.current?.closest('tr');
    const listener = (event: MouseEvent) => onMouse(event);
    const events = ['mouseover', 'mousemove', 'mouseleave'] as const;
    for (const type of events) row?.addEventListener(type, listener);
    return () => {
      for (const type of events) row?.removeEventListener(type, listener);
    };
  }, [cell]);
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
