import type { ReactElement, ReactNode } from 'react';
import {
  act,
  render as rtlRender,
  type RenderOptions,
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ApiProvider } from '../../services/api-context';
import { ClusterProvider } from '../../features/clusters/ClusterContext';
import { ImageLoadProvider } from '../../features/images/ImageLoadContext';
import { PluginProvider } from '../../features/plugins/PluginProvider';

export interface CustomRenderOptions extends Omit<RenderOptions, 'wrapper'> {
  /** The address the app is at, with `path` for its parameters. */
  route?: string;
  /** The route of the component, such as `/clusters/:name`. */
  path?: string;
  /** Every address the router has been at. */
  initialEntries?: string[];
  /** The API (`mockElectronAPI` when it is not given). */
  api?: typeof window.electron;
}

function AppProviders({ children }: { children: ReactNode }) {
  return (
    <ClusterProvider>
      <ImageLoadProvider>
        <PluginProvider>{children}</PluginProvider>
      </ImageLoadProvider>
    </ClusterProvider>
  );
}

function renderInside(
  Providers: (props: { children: ReactNode }) => ReactNode,
  ui: ReactElement,
  {
    route,
    path,
    initialEntries = [route ?? '/'],
    api,
    ...options
  }: CustomRenderOptions = {}
) {
  return rtlRender(ui, {
    wrapper: ({ children }) => (
      <ApiProvider api={api}>
        <Providers>
          <MemoryRouter initialEntries={initialEntries}>
            {path ? (
              <Routes>
                <Route path={path} element={children} />
              </Routes>
            ) : (
              children
            )}
          </MemoryRouter>
        </Providers>
      </ApiProvider>
    ),
    ...options,
  });
}

/**
 * Renders a component with the API and the router, and nothing else. What the
 * component asks for when it appears is for the test to wait for.
 *
 * @example
 * render(<Button>Save</Button>);
 */
export function render(ui: ReactElement, options?: CustomRenderOptions) {
  return renderInside(({ children }) => children, ui, options);
}

/**
 * Renders a component inside the providers of the app too (clusters, images and
 * plugins), for one that reads them. They ask for their data when they appear,
 * and this waits for the answers, those of the component included. To see what
 * is on the screen before an answer, mock it with a promise that the test ends.
 *
 * @example
 * await renderInApp(<ClusterDetails />, {
 *   route: '/clusters/my-cluster',
 *   path: '/clusters/:name',
 * });
 */
export async function renderInApp(
  ui: ReactElement,
  options?: CustomRenderOptions
) {
  return act(async () => renderInside(AppProviders, ui, options));
}

// Everything else of React Testing Library, and userEvent.
export * from '@testing-library/react';
export { default as userEvent } from '@testing-library/user-event';
