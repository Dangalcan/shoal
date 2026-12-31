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
          </tr>
        </tbody>
      </table>
      <button>After</button>
    </ApiProvider>
  );
  return screen.getByRole('cell');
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
const linksIn = (element: HTMLElement) => within(element).getAllByRole('link');

beforeEach(() => {
  vi.useFakeTimers();
  api = createMockElectronAPI() as Mocked<Window['electron']>;
  // jsdom hides a popover, but cannot show it.
  HTMLElement.prototype.togglePopover = function (open) {
    this.style.display = open ? 'block' : '';
    return open === true;
  };
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(HTMLElement.prototype, 'togglePopover');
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

    fireEvent.mouseEnter(cell);
    fireEvent.focus(within(cell).getByRole('link'));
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

      fireEvent.mouseEnter(cell);
      expect(isOpen()).toBe(false);
      wait(200);
      expect(isOpen()).toBe(true);

      // Out for a moment, on the way to the list
      fireEvent.mouseLeave(cell);
      wait(100);
      fireEvent.mouseEnter(cell);
      wait(1_000);
      expect(isOpen()).toBe(true);

      fireEvent.mouseLeave(cell);
      wait(300);
      expect(isOpen()).toBe(false);
    });

    it('brings up nothing when it only crosses the table', () => {
      const cell = renderAddresses('10.0.0.1', '10.0.0.2');

      fireEvent.mouseEnter(cell);
      wait(100);
      fireEvent.mouseLeave(cell);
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
      // Whatever else Escape closes stays
      expect(outside).not.toHaveBeenCalled();
      document.body.removeEventListener('keydown', outside);
    });

    it('keeps the list when the mouse goes by, but not after a click', () => {
      const cell = renderAddresses('10.0.0.1', '10.0.0.2');
      focus(linksIn(cell)[0]!);

      focusVisible(true);
      fireEvent.mouseLeave(cell);
      wait(1_000);
      expect(isOpen()).toBe(true);

      // The focus that a click leaves is not a visible one
      vi.restoreAllMocks();
      focusVisible(false);
      fireEvent.mouseLeave(cell);
      wait(1_000);
      expect(isOpen()).toBe(false);
    });
  });
});
