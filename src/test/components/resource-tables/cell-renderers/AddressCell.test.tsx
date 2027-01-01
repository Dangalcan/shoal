import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mocked,
} from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ApiProvider } from '../../../../services/api-context';
import { createMockElectronAPI } from '../../../utils/mocks';
import { renderCell } from '../../../../components/resource-tables/cell-renderers/renderCell';
import type { K8sResource } from '../../../../types/k8s-types';

const ingress = (...addresses: string[]): K8sResource => ({
  metadata: {
    name: 'web',
    namespace: 'default',
    uid: '1',
    creationTimestamp: '2026-01-01T00:00:00Z',
  },
  spec: {},
  status: { loadBalancer: { ingress: addresses.map((ip) => ({ ip })) } },
});

let api: Mocked<Window['electron']>;

function renderAddresses(...addresses: string[]) {
  render(
    <ApiProvider api={api}>
      <table>
        <tbody>
          <tr>
            {renderCell({
              colId: 'address',
              resource: ingress(...addresses),
              resourceType: 'ingress',
              style: {},
            })}
            <td>
              <button>Delete web</button>
            </td>
          </tr>
        </tbody>
      </table>
      <button>After</button>
    </ApiProvider>
  );
  const [cell] = screen.getAllByRole('cell');
  cell!.getBoundingClientRect = () => new DOMRect(100, 10, 150, 50);
  return cell!;
}

const list = () => screen.getByRole('list', { name: 'Addresses of web' });
const isOpen = () => screen.queryByRole('list') !== null;
const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};
const focus = (element: HTMLElement) => {
  act(() => element.focus());
};
/** Takes the mouse to an element, at a place of the window. */
const mouseTo = (element: HTMLElement, clientX = 0, clientY = 0) => {
  fireEvent.mouseOver(element, { clientX, clientY });
  fireEvent.mouseMove(element, { clientX, clientY });
};
const rowButton = () => screen.getByRole('button', { name: 'Delete web' });
const linksIn = (element: HTMLElement) => within(element).getAllByRole('link');

beforeEach(() => {
  vi.useFakeTimers();
  api = createMockElectronAPI() as Mocked<Window['electron']>;
  // jsdom hides a popover, but cannot show it.
  HTMLElement.prototype.showPopover = function () {
    this.style.display = 'block';
  };
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
});

describe('the addresses of an Ingress', () => {
  it('has all of them in the cell and in the list, each with its link', () => {
    const cell = renderAddresses('10.0.0.1', '10.0.0.2', '10.0.0.3');

    const pages = ['http://10.0.0.1', 'http://10.0.0.2', 'http://10.0.0.3'];
    const pagesIn = (element: HTMLElement) =>
      linksIn(element).map((link) => link.getAttribute('href'));
    expect(pagesIn(cell)).toEqual(pages);

    focus(linksIn(cell)[0]!);
    expect(pagesIn(list())).toEqual(pages);
    expect(cell).toHaveTextContent(/^10\.0\.0\.1, 10\.0\.0\.2, 10\.0\.0\.3/);
  });

  it('opens an address in the browser, and nowhere else', () => {
    focus(linksIn(renderAddresses('10.0.0.1', '10.0.0.2'))[0]!);

    // `false`: the window does not follow the link
    expect(
      fireEvent.click(within(list()).getByRole('link', { name: '10.0.0.2' }))
    ).toBe(false);

    expect(api.openExternal).toHaveBeenCalledExactlyOnceWith('http://10.0.0.2');
  });

  it('needs no list for one address', () => {
    const cell = renderAddresses('10.0.0.1');

    mouseTo(cell, 110, 20);
    focus(within(cell).getByRole('link'));
    wait(1_000);

    expect(screen.queryByRole('list')).toBeNull();
    expect(within(cell).getByRole('link')).toHaveAttribute(
      'title',
      'http://10.0.0.1'
    );
  });

  it('shows as a text what is not an address', () => {
    const cell = renderAddresses('javascript:alert(1)', '10.0.0.2');

    expect(cell).toHaveTextContent(/^javascript:alert\(1\), 10\.0\.0\.2/);
    focus(within(cell).getByRole('link', { name: '10.0.0.2' }));
    expect(list()).toHaveTextContent('javascript:alert(1)');
    expect(linksIn(list())).toHaveLength(1);
  });

  it.each([[['a/b', 'c/d'], 'a/b, c/d'] as const, [[], '<pending>'] as const])(
    'is a text like any other with no address to open: %j',
    (addresses, text) => {
      const cell = renderAddresses(...addresses);

      expect(cell).toHaveTextContent(text);
      expect(cell).toHaveAttribute('title', text);
      expect(within(cell).queryByRole('link')).toBeNull();
    }
  );

  describe('with the mouse', () => {
    it('brings up the list, which stays while the mouse is in it', () => {
      const cell = renderAddresses('10.0.0.1', '10.0.0.2');

      mouseTo(cell, 110, 20);
      expect(isOpen()).toBe(false);
      wait(200);
      expect(isOpen()).toBe(true);

      // Out for a moment, on the way to the list
      mouseTo(rowButton(), 90, 20);
      wait(100);
      mouseTo(linksIn(list())[1]!, 110, 90);
      wait(1_000);
      expect(isOpen()).toBe(true);

      // Out of the window, from over the cell
      fireEvent.mouseLeave(cell.closest('tr')!, { clientX: 110, clientY: 20 });
      wait(300);
      expect(isOpen()).toBe(false);
    });

    it('brings up nothing when it only crosses the table', () => {
      const cell = renderAddresses('10.0.0.1', '10.0.0.2');

      mouseTo(cell, 110, 20);
      wait(100);
      mouseTo(rowButton(), 260, 20);
      wait(1_000);

      expect(isOpen()).toBe(false);
    });

    it.each([[['10.0.0.1']], [['10.0.0.1', '10.0.0.2']]])(
      'brings up the list from a button of the row that is over the cell: %j',
      (addresses) => {
        renderAddresses(...addresses);

        mouseTo(rowButton(), 240, 20);
        wait(200);
        expect(linksIn(list())).toHaveLength(addresses.length);

        mouseTo(linksIn(list())[0]!, 110, 90);
        wait(1_000);
        expect(isOpen()).toBe(true);

        // The next button is out of the cell
        mouseTo(rowButton(), 251, 20);
        wait(300);
        expect(isOpen()).toBe(false);
      }
    );

    it.each([
      ['left of', 99, 20],
      ['right of', 250, 20],
      ['over', 110, 9],
      ['under', 110, 60],
    ])('brings up nothing from what is %s the cell', (_, x, y) => {
      renderAddresses('10.0.0.1', '10.0.0.2');

      mouseTo(rowButton(), x, y);
      wait(1_000);

      expect(isOpen()).toBe(false);
    });

    it('does not bring back a list that was closed with Escape', () => {
      const cell = renderAddresses('10.0.0.1', '10.0.0.2');
      mouseTo(cell, 110, 20);
      wait(200);

      fireEvent.keyDown(linksIn(cell)[0]!, { key: 'Escape' });
      mouseTo(cell, 112, 20);
      wait(1_000);

      expect(isOpen()).toBe(false);
    });
  });

  describe('with the keyboard', () => {
    const focusVisible = (visible: boolean) => {
      const { querySelector } = HTMLElement.prototype;
      vi.spyOn(HTMLElement.prototype, 'querySelector').mockImplementation(
        function (this: HTMLElement, selector: string) {
          return selector === ':focus-visible'
            ? visible
              ? document.activeElement
              : null
            : querySelector.call(this, selector);
        }
      );
    };
    afterEach(() => vi.restoreAllMocks());

    it('stops once at each address', () => {
      const cell = renderAddresses('not an address', '10.0.0.1', '10.0.0.2');

      const stopsIn = (element: HTMLElement) =>
        linksIn(element)
          .filter((link) => link.tabIndex === 0)
          .map((link) => link.textContent);
      expect(stopsIn(cell)).toEqual(['10.0.0.1']);

      focus(linksIn(cell)[0]!);
      expect(stopsIn(list())).toEqual(['10.0.0.2']);
    });

    it('brings up the list, and takes it away when it leaves the cell', () => {
      const cell = renderAddresses('10.0.0.1', '10.0.0.2');
      const [first] = linksIn(cell);

      focus(first!);
      expect(isOpen()).toBe(true);

      focus(linksIn(list())[1]!);
      expect(isOpen()).toBe(true);

      focus(screen.getByRole('button', { name: 'After' }));
      expect(isOpen()).toBe(false);
    });

    it('closes the list with Escape, and goes back to the cell', () => {
      const cell = renderAddresses('10.0.0.1', '10.0.0.2');
      const [first] = linksIn(cell);
      const outside = vi.fn();
      document.body.addEventListener('keydown', outside);

      focus(first!);
      focus(linksIn(list())[1]!);
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });

      expect(isOpen()).toBe(false);
      expect(first).toHaveFocus();
      // Whatever else Escape closes stays, until it is pressed again
      expect(outside).not.toHaveBeenCalled();
      fireEvent.keyDown(first!, { key: 'Escape' });
      expect(outside).toHaveBeenCalledOnce();
      document.body.removeEventListener('keydown', outside);
    });

    it('keeps the list that the mouse has just left', () => {
      const cell = renderAddresses('10.0.0.1', '10.0.0.2');
      mouseTo(cell, 110, 20);
      wait(200);

      fireEvent.mouseLeave(cell.closest('tr')!);
      focus(linksIn(cell)[0]!);
      wait(1_000);

      expect(isOpen()).toBe(true);
    });

    it('keeps the list when the mouse goes by, but not after a click', () => {
      const cell = renderAddresses('10.0.0.1', '10.0.0.2');
      focus(linksIn(cell)[0]!);

      focusVisible(true);
      mouseTo(cell, 110, 20);
      fireEvent.mouseLeave(cell.closest('tr')!);
      wait(1_000);
      expect(isOpen()).toBe(true);

      // The focus that a click leaves is not a visible one
      vi.restoreAllMocks();
      focusVisible(false);
      mouseTo(cell, 110, 20);
      fireEvent.mouseLeave(cell.closest('tr')!);
      wait(1_000);
      expect(isOpen()).toBe(false);
    });
  });
});
