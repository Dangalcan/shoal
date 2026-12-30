import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Info, RefreshCw, FileText, FolderOpen, Bug, Star } from 'lucide-react';
import { toast } from 'sonner';
import { errorToast } from '../../lib/error-toast';
import { Card, Button } from '../../components/ui';
import { useApi } from '../../services/api-context';
import { useSupportActions } from './useSupportActions';
import { VerboseLoggingSetting } from '../app-logs/VerboseLoggingSetting';
import { AutomaticUpdatesSetting } from '../updates/AutomaticUpdatesSetting';
import type { UpdateStatus } from '../../types.d';

const REPO_URL = 'https://github.com/Dangalcan/shoal';

/**
 * Where the macOS build, which cannot update itself yet, learns how to get a
 * new version: releases do not carry the .dmg files until the build has been
 * tried on a real Mac, and the README's Installation section says where they
 * are meanwhile (the macOS workflow's artifact) and once they are attached.
 */
const MAC_INSTALL_URL = `${REPO_URL}#-installation`;

/** Settings card: version, update check, logs, bug reports and the repository. */
export function AboutCard() {
  const api = useApi();
  const { info, openLogsFolder, reportProblem } = useSupportActions();
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);

  // Answer a manual check; "available"/"downloaded" toasts come from
  // useAppUpdates (features/updates) for every check.
  useEffect(() => {
    if (!api.onUpdateStatus) return;
    return api.onUpdateStatus((status: UpdateStatus) => {
      if (!checkingRef.current) return;
      if (status.state === 'checking' || status.state === 'downloading') {
        return;
      }
      checkingRef.current = false;
      setChecking(false);
      if (status.state === 'not-available') {
        toast.success('You are on the latest version');
      } else if (status.state === 'error') {
        errorToast('Could not check for updates', {
          description: status.message,
        });
      }
    });
  }, [api]);

  const handleCheckForUpdates = async () => {
    checkingRef.current = true;
    setChecking(true);
    const result = await api.checkForAppUpdates();
    const outcome = result.success ? result.data : 'error';
    if (outcome === 'started') return; // the status listener above finishes
    checkingRef.current = false;
    setChecking(false);
    if (outcome === 'portable') {
      toast.info('This build cannot update itself', {
        description:
          'The portable version updates by downloading the new release.',
      });
    } else if (outcome === 'package') {
      toast.info('This build cannot update itself', {
        description:
          'Installed from a package: update it with your package manager or download the new release.',
      });
    } else if (outcome === 'unsigned') {
      toast.info('This build cannot update itself', {
        description:
          'The macOS build is not signed yet, and macOS only installs signed updates. The installation guide says where to get the new version.',
        action: {
          label: 'How to update',
          onClick: () => void api.openExternal(MAC_INSTALL_URL),
        },
      });
    } else if (outcome === 'dev') {
      toast.info('Update checks only run in installed builds');
    } else if (!result.success) {
      errorToast('Could not check for updates', {
        description: result.error,
      });
    }
    // 'error' from a started check: the updater already reported it through
    // the status listener.
  };

  return (
    <Card title="About & Support" icon={<Info size={18} />}>
      <div className="settings-form">
        <div className="settings-form__row">
          <div>
            <label className="settings-form__label">Version</label>
            <p className="settings-form__hint">
              Shoal {info?.version ?? '...'}
              {info ? ` · ${info.platform} ${info.arch}` : ''}
            </p>
            {info?.platform === 'darwin' && (
              <p className="settings-form__hint">
                Experimental macOS build: it does not update itself yet.
              </p>
            )}
          </div>
          <Button
            size="sm"
            onClick={handleCheckForUpdates}
            loading={checking}
            icon={<RefreshCw size={16} />}
          >
            Check for updates
          </Button>
        </div>

        <AutomaticUpdatesSetting />

        <div className="settings-form__row">
          <div>
            <label className="settings-form__label">Logs</label>
            <p className="settings-form__hint">
              Errors are written to a local log file. Nothing is sent anywhere.
            </p>
          </div>
          <div className="settings-form__actions">
            <Link to="/app-logs" className="btn btn--secondary btn--sm">
              <FileText size={16} aria-hidden="true" />
              View logs
            </Link>
            <Button
              size="sm"
              variant="secondary"
              onClick={openLogsFolder}
              icon={<FolderOpen size={16} />}
            >
              Open logs folder
            </Button>
          </div>
        </div>

        <VerboseLoggingSetting />

        <div className="settings-form__row">
          <div>
            <label className="settings-form__label">Found a bug?</label>
            <p className="settings-form__hint">
              Opens a prefilled GitHub issue with your version and OS.
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={reportProblem}
            icon={<Bug size={16} />}
          >
            Report a problem
          </Button>
        </div>

        <div className="settings-form__row">
          <div>
            <label className="settings-form__label">Enjoying Shoal?</label>
            <p className="settings-form__hint">
              A star on GitHub helps other people find it.
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void api.openExternal(REPO_URL)}
            icon={<Star size={16} />}
          >
            Star on GitHub
          </Button>
        </div>
      </div>
    </Card>
  );
}
