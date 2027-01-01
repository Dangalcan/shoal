import { useState } from 'react';
import {
  Download,
  Check,
  Package,
  ChevronLeft,
  ChevronRight,
  ShoppingCart,
  BadgeCheck,
  Clock,
  AlertTriangle,
  X,
  Loader2,
} from 'lucide-react';
import type { MarketplaceEntry } from '../../types';
import { StarRating } from './StarRating';
import { useInstallPlugin } from './useInstallPlugin';
import { usePurchasePlugin } from './usePurchasePlugin';
import { getOwnershipState, formatExpiry } from './ownership';
import { BaseModal } from '../../components/modals/BaseModal';
import {
  isPluginPermission,
  type PluginPermission,
} from '../../../electron/shared/plugin-permissions';

interface PluginDetailModalProps {
  entry: MarketplaceEntry;
  onClose: () => void;
}

const CATEGORY_COLORS: Record<string, string> = {
  Monitoring: '#0ea5e9',
  Security: '#16a34a',
  DevTools: '#d97706',
  Networking: '#0284c7',
  Logging: '#f59e0b',
  Storage: '#8b5cf6',
  'CI/CD': '#06b6d4',
  Themes: '#ec4899',
};

function categoryTint(color: string) {
  return {
    background: `color-mix(in srgb, ${color} 13%, transparent)`,
    border: `1px solid color-mix(in srgb, ${color} 27%, transparent)`,
  };
}

const PERMISSION_LABELS: Record<
  PluginPermission,
  { label: string; description: string }
> = {
  kubernetes: {
    label: 'Read the cluster',
    description:
      'List and read resources, logs, metrics and events (Secrets without their data)',
  },
  'kubernetes:write': {
    label: 'Change the cluster',
    description:
      'Create, update and delete resources, apply manifests, run commands in pods',
  },
  helm: {
    label: 'Helm',
    description:
      'Install, upgrade, roll back and uninstall releases, manage repositories',
  },
  secrets: {
    label: 'Secret data',
    description: 'Read the contents of Secrets',
  },
  ui: {
    label: 'UI Extensions',
    description: 'Add sidebar items, pages, modals and notifications',
  },
  storage: {
    label: 'Local Storage',
    description: 'Store persistent data on this machine',
  },
  clipboard: {
    label: 'Clipboard',
    description: 'Copy text to your clipboard (never read it)',
  },
  downloads: {
    label: 'Save files',
    description: 'Save files it builds, after asking you where',
  },
};

export function PluginDetailModal({ entry, onClose }: PluginDetailModalProps) {
  const { isInstalled, hasUpdate, installedPlugin, installing, handleInstall } =
    useInstallPlugin(entry.id, entry.name);
  const { purchasing, awaitingPayment, handlePurchase, cancelPurchase } =
    usePurchasePlugin(entry.id, entry.name);
  const [activeScreenshot, setActiveScreenshot] = useState(0);

  const isPaid = entry.price > 0;
  const ownership = getOwnershipState(installedPlugin, isPaid);
  const licenseExpiry = formatExpiry(installedPlugin?.licenseInfo?.expiresAt);
  const trialEnd = formatExpiry(installedPlugin?.licenseInfo?.trialEndsAt);

  const screenshots = entry.screenshots ?? [];
  const tags = entry.tags ?? [];
  const categoryColor =
    CATEGORY_COLORS[entry.category] ?? 'var(--color-primary)';

  const prevScreenshot = () =>
    setActiveScreenshot(
      (i) => (i - 1 + screenshots.length) % screenshots.length
    );
  const nextScreenshot = () =>
    setActiveScreenshot((i) => (i + 1) % screenshots.length);

  const pluginIcon = (
    <div
      className="plugin-detail-modal__icon"
      style={categoryTint(categoryColor)}
    >
      {entry.icon ? (
        <img src={entry.icon} alt={entry.name} width={32} height={32} />
      ) : (
        <Package size={24} style={{ color: categoryColor }} />
      )}
    </div>
  );

  return (
    <BaseModal
      isOpen={true}
      onClose={onClose}
      title={entry.name}
      subtitle={`by ${entry.author} · v${entry.version}`}
      icon={pluginIcon}
      className="plugin-detail-modal"
      maxWidth="760px"
    >
      <div className="plugin-detail-modal__body">
        {/* Gallery — full width at top */}
        {screenshots.length > 0 && (
          <div className="plugin-detail-modal__gallery">
            <div className="plugin-detail-modal__gallery-main">
              <img
                src={screenshots[activeScreenshot]}
                alt={`${entry.name} screenshot ${activeScreenshot + 1}`}
                className="plugin-detail-modal__screenshot"
              />
              {screenshots.length > 1 && (
                <>
                  <button
                    className="plugin-detail-modal__gallery-nav prev"
                    onClick={prevScreenshot}
                    aria-label="Previous screenshot"
                  >
                    <ChevronLeft size={20} />
                  </button>
                  <button
                    className="plugin-detail-modal__gallery-nav next"
                    onClick={nextScreenshot}
                    aria-label="Next screenshot"
                  >
                    <ChevronRight size={20} />
                  </button>
                </>
              )}
            </div>
            {screenshots.length > 1 && (
              <div className="plugin-detail-modal__thumbnails">
                {screenshots.map((src, i) => (
                  <img
                    key={i}
                    src={src}
                    alt={`Screenshot ${i + 1}`}
                    className={`plugin-detail-modal__thumb ${i === activeScreenshot ? 'active' : ''}`}
                    onClick={() => setActiveScreenshot(i)}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Meta strip: category · rating · price */}
        <div className="plugin-detail-modal__meta-row">
          <div
            className="plugin-detail-modal__category-badge"
            style={{
              ...categoryTint(categoryColor),
              color: categoryColor,
            }}
          >
            {entry.category}
          </div>
          {entry.rating !== undefined && (
            <StarRating
              rating={entry.rating}
              reviews={entry.reviews}
              size={16}
            />
          )}
          <div className="plugin-detail-modal__price">
            {entry.price === 0 ? (
              <span className="price-free">Free</span>
            ) : (
              <span className="price-paid">${entry.price}</span>
            )}
          </div>
        </div>

        {/* Install / purchase action */}
        <div className="plugin-detail-modal__actions">
          {purchasing ? (
            <div className="plugin-detail-modal__purchase-row">
              <button className="btn btn--primary btn--full" disabled>
                <Loader2 size={16} className="animate-spin" />
                {awaitingPayment ? 'Waiting for payment...' : 'Purchasing...'}
              </button>
              {awaitingPayment && (
                <button
                  className="btn btn--outline plugin-detail-modal__cancel-btn"
                  onClick={cancelPurchase}
                  title="Cancel purchase"
                >
                  <X size={14} /> Cancel
                </button>
              )}
            </div>
          ) : entry.incompatible && !isInstalled ? (
            // This Shoal cannot run it (engines.shoal); the install is refused.
            <>
              <button className="btn btn--outline btn--full" disabled>
                <AlertTriangle size={16} /> Needs Shoal {entry.engines?.shoal}
              </button>
              <div className="plugin-detail-modal__license-note">
                {entry.incompatible}
              </div>
            </>
          ) : ownership === 'expired' ? (
            <>
              <div className="plugin-detail-modal__license-note plugin-detail-modal__license-note--expired">
                <AlertTriangle size={14} /> Your license has expired
                {licenseExpiry ? ` (on ${licenseExpiry})` : ''}.
              </div>
              <button
                className="btn btn--warning btn--full"
                onClick={handlePurchase}
              >
                <ShoppingCart size={16} /> Buy again — ${entry.price}
              </button>
            </>
          ) : hasUpdate ? (
            // Same as the card: an installed plugin with a newer version
            // in the marketplace offers the update, whatever its licence.
            <button
              className="btn btn--warning btn--full"
              onClick={handleInstall}
              disabled={installing}
            >
              {installing ? (
                <>
                  <Loader2 size={16} className="animate-spin" /> Installing...
                </>
              ) : (
                <>
                  <Download size={16} /> Update
                </>
              )}
            </button>
          ) : ownership === 'licensed' ? (
            <>
              <button
                className="btn btn--outline btn--full btn--success"
                disabled
              >
                <BadgeCheck size={16} /> Licensed
              </button>
              {licenseExpiry && (
                <div className="plugin-detail-modal__license-note">
                  License valid until {licenseExpiry}.
                </div>
              )}
            </>
          ) : ownership === 'trial' ? (
            <>
              <button
                className="btn btn--outline btn--full btn--success"
                disabled
              >
                <Clock size={16} /> Trial active
              </button>
              <div className="plugin-detail-modal__license-note">
                {trialEnd ? `Trial ends ${trialEnd}. ` : ''}Buy a license to
                keep using {entry.name} afterwards.
              </div>
            </>
          ) : isInstalled ? (
            <button
              className="btn btn--outline btn--full btn--success"
              disabled
            >
              <Check size={16} /> Installed
            </button>
          ) : isPaid ? (
            <button
              className="btn btn--primary btn--full"
              onClick={handlePurchase}
            >
              <ShoppingCart size={16} /> Buy & Install — ${entry.price}
            </button>
          ) : (
            <button
              className="btn btn--primary btn--full"
              onClick={handleInstall}
              disabled={installing}
            >
              {installing ? (
                <>
                  <Loader2 size={16} className="animate-spin" /> Installing...
                </>
              ) : (
                <>
                  <Download size={16} /> Install
                </>
              )}
            </button>
          )}
        </div>

        {/* Tags */}
        {tags.length > 0 && (
          <div className="plugin-detail-modal__tags">
            <h4>Tags</h4>
            <div className="plugin-detail-modal__tag-list">
              {tags.map((tag) => (
                <span key={tag} className="plugin-detail-modal__tag">
                  {tag}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Long description */}
        <div className="plugin-detail-modal__description">
          <h3>About</h3>
          <p>{entry.longDescription || entry.description}</p>
        </div>

        {/* Changelog */}
        {entry.changelog && (
          <div className="plugin-detail-modal__changelog">
            <h3>What&apos;s New</h3>
            <pre>{entry.changelog}</pre>
          </div>
        )}

        {/* Permissions */}
        {entry.manifest?.permissions &&
          entry.manifest.permissions.length > 0 && (
            <div className="plugin-detail-modal__permissions">
              <h4>Permissions</h4>
              {entry.manifest.permissions.map((perm) => {
                const info = isPluginPermission(perm)
                  ? PERMISSION_LABELS[perm]
                  : { label: perm, description: '' };
                return (
                  <div
                    key={perm}
                    className="plugin-detail-modal__permission-item"
                  >
                    <span className="plugin-detail-modal__permission-label">
                      {info.label}
                    </span>
                    <span className="plugin-detail-modal__permission-desc">
                      {info.description}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
      </div>
    </BaseModal>
  );
}
