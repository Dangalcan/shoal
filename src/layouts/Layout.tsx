import { Outlet, useLocation } from 'react-router-dom';
import { Sidebar } from '../components/Sidebar';
import { ErrorBoundary } from '../components/common/ErrorBoundary';
import { Notifications } from '../components/common/Notifications';
import { AppUpdateNotifier } from '../features/updates/AppUpdateNotifier';
import { useOpenAppLogs } from '../features/app-logs/useOpenAppLogs';
import { usePortForwardNotice } from '../features/portforward/usePortForwardNotice';

export function Layout() {
  const location = useLocation();
  useOpenAppLogs();
  usePortForwardNotice();
  return (
    <div className="layout-container">
      <Notifications />
      <AppUpdateNotifier />
      <Sidebar />
      <main className="layout-main">
        {/* A page that throws shows its error here; the sidebar stays usable,
            and navigating elsewhere (new key) gives a fresh page. */}
        <ErrorBoundary key={location.pathname}>
          <Outlet />
        </ErrorBoundary>
      </main>
    </div>
  );
}
