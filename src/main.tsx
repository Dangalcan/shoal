import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { ApiProvider } from './services/api-context';
import { ClusterProvider } from './features/clusters/ClusterContext';
import { ImageLoadProvider } from './features/images/ImageLoadContext';
import '../styles/tailwind.css';
import '../styles/index.scss';
import { PluginProvider } from './features/plugins/PluginProvider';
import { PluginNotifications } from './features/plugins/PluginNotifications';
import { PluginModalBridge } from './features/plugins/PluginModalBridge';
import { installGlobalErrorHandlers } from './lib/error-reporting';
import { applyInitialTheme } from './lib/theme-boot';

// Uncaught errors and unhandled rejections go to the main log file.
installGlobalErrorHandlers();
// The saved theme goes on <html> before the first render: no light flash.
applyInitialTheme();

// Plugin UIs run in sandboxed iframes (see features/plugins/sandbox); the host
// realm no longer exposes React/UI globals or executes plugin renderer code.

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <ApiProvider>
        <ClusterProvider>
          <ImageLoadProvider>
            <PluginProvider>
              <PluginNotifications />
              <PluginModalBridge />
              <App />
            </PluginProvider>
          </ImageLoadProvider>
        </ClusterProvider>
      </ApiProvider>
    </ErrorBoundary>
  </React.StrictMode>
);
