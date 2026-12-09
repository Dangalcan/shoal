(function () {
  /**
   * Namespace Watcher — Renderer
   *
   * Full-page namespace dashboard built from the app's K8sUI kit, so it looks
   * like Shoal's own pages in the light and the dark theme: a header with the
   * context, stat cards, a search box and a table of namespaces with their
   * phase, resource counts (pods, deployments, services) and age. A row opens
   * to show its labels, annotations, creation time, resource quotas and limit
   * ranges.
   *
   * Data comes from the host through window.k8sPlugin.kubernetes (resolves
   * with plain data, throws on failure). Settings (showSystemNamespaces,
   * refreshInterval) come from window.k8sPlugin.settings.get().
   */

  const { React, K8sUI, pluginUIRegistry, LucideIcons } = window;
  const { useState, useEffect, useCallback, useMemo, useRef } = React;
  const h = React.createElement;
  const {
    Page,
    PageHeader,
    Button,
    StatGrid,
    StatCard,
    Toolbar,
    SearchInput,
    Card,
    Table,
    THead,
    TBody,
    Tr,
    Th,
    Td,
    Badge,
    Chip,
    EmptyState,
    ErrorState,
    LoadingState,
  } = K8sUI;
  const {
    Eye,
    RefreshCw,
    Layers,
    Box,
    Globe,
    Clock,
    AlertTriangle,
    CheckCircle2,
    ChevronDown,
    ChevronRight,
    Loader2,
    Shield,
    Tag,
  } = LucideIcons;

  /** A resource list from the host, or [] when the call fails. */
  const listResources = (args) =>
    window.k8sPlugin.kubernetes
      .getResources(args)
      .then((list) => (Array.isArray(list) ? list : []))
      .catch(() => []);

  /** Same, but null on failure so the UI can show "unknown" instead of 0. */
  const listResourcesOrNull = (args) =>
    window.k8sPlugin.kubernetes
      .getResources(args)
      .then((list) => (Array.isArray(list) ? list : []))
      .catch(() => null);

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function ageString(ts) {
    if (!ts) return '—';
    const secs = Math.floor((Date.now() - new Date(ts).getTime()) / 1000);
    if (secs < 60) return `${secs}s`;
    const mins = Math.floor(secs / 60);
    if (mins < 60) return `${mins}m`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days}d`;
    return `${Math.floor(days / 30)}mo`;
  }

  /** Badge variant of a namespace phase. */
  const PHASE_VARIANT = { Active: 'success', Terminating: 'warning' };

  const SYSTEM_PREFIXES = ['kube-', 'openshift-'];
  const SYSTEM_EXACT = new Set([
    'default',
    'kube-system',
    'kube-public',
    'kube-node-lease',
  ]);

  function isSystemNamespace(name) {
    if (SYSTEM_EXACT.has(name)) return true;
    return SYSTEM_PREFIXES.some((p) => name.startsWith(p));
  }

  /** Rows of a ResourceQuota: each resource with "used / hard" when known. */
  function quotaRows(quota) {
    const hard = quota.status?.hard ?? quota.spec?.hard ?? {};
    return Object.entries(hard).map(([k, v]) => [
      k,
      quota.status?.used?.[k] !== undefined
        ? `${quota.status.used[k]} / ${v}`
        : String(v),
    ]);
  }

  /** Rows of a LimitRange: one per limit, its bounds on one line. */
  function limitRows(limitRange) {
    return (limitRange.spec?.limits ?? []).map((lim) => [
      lim.type ?? 'Limit',
      ['default', 'defaultRequest', 'max', 'min']
        .filter((f) => lim[f])
        .map(
          (f) => `${f}: cpu=${lim[f].cpu ?? '—'} mem=${lim[f].memory ?? '—'}`
        )
        .join(' · ') || '—',
    ]);
  }

  // ---------------------------------------------------------------------------
  // Sub-components
  // ---------------------------------------------------------------------------

  function DetailSection({ icon, title, children }) {
    return h(
      'section',
      { className: 'nw-detail__section' },
      h('h3', { className: 'nw-detail__title' }, icon, title),
      children
    );
  }

  const emptyText = (text) => h('p', { className: 'nw-detail__empty' }, text);

  /** Key/value pairs in mono type, each value whole in its tooltip. */
  function KeyValues({ rows }) {
    return h(
      'dl',
      { className: 'nw-kv' },
      rows.map(([key, value], i) =>
        h(
          'div',
          { key: i, className: 'nw-kv__row' },
          h('dt', { className: 'nw-kv__key', title: key }, key),
          h('dd', { className: 'nw-kv__value', title: value }, value)
        )
      )
    );
  }

  function LabelChips({ labels }) {
    const entries = Object.entries(labels);
    const overflow = entries.length - 4;
    return h(
      'div',
      { className: 'nw-chips' },
      entries
        .slice(0, 4)
        .map(([k, v]) =>
          h(
            'span',
            { key: k, title: `${k}=${v}` },
            h(Chip, { mono: true }, `${k}=${v}`)
          )
        ),
      overflow > 0 ? h(Chip, null, `+${overflow}`) : null
    );
  }

  function Governance({ loading, governance }) {
    if (loading) {
      return h(
        'p',
        { className: 'nw-detail__empty' },
        h(Loader2, { size: 14, className: 'animate-spin' }),
        'Loading…'
      );
    }
    if (
      !governance ||
      (governance.quotas.length === 0 && governance.limitRanges.length === 0)
    ) {
      return emptyText('No quotas or limit ranges');
    }
    const block = (key, name, rows) =>
      h(
        'div',
        { key },
        h('p', { className: 'nw-quota__name' }, name),
        h(KeyValues, { rows })
      );
    return h(
      'div',
      { className: 'nw-quotas' },
      governance.quotas.map((q) =>
        block(
          `q-${q.metadata?.name}`,
          `Quota: ${q.metadata?.name}`,
          quotaRows(q)
        )
      ),
      governance.limitRanges.map((lr) =>
        block(
          `lr-${lr.metadata?.name}`,
          `LimitRange: ${lr.metadata?.name}`,
          limitRows(lr)
        )
      )
    );
  }

  function NamespaceRow({ ns, expanded, onToggle, resourceCounts, context }) {
    const name = ns.metadata?.name ?? '—';
    const phase = ns.status?.phase ?? 'Unknown';
    const created = ns.metadata?.creationTimestamp;
    const labels = ns.metadata?.labels ?? {};
    const annotations = Object.entries(ns.metadata?.annotations ?? {});
    const counts = resourceCounts[name] ?? {};
    const system = isSystemNamespace(name);

    // ResourceQuotas + LimitRanges are fetched lazily on first expand
    const [governance, setGovernance] = useState(null); // {quotas, limitRanges} | null
    const [governanceLoading, setGovernanceLoading] = useState(false);

    useEffect(() => {
      if (!expanded || governance || governanceLoading || !context || !name)
        return;
      setGovernanceLoading(true);
      Promise.all([
        listResources({
          contextName: context,
          resourceType: 'resourcequotas',
          namespace: name,
        }),
        listResources({
          contextName: context,
          resourceType: 'limitranges',
          namespace: name,
        }),
      ])
        .then(([quotas, limitRanges]) => {
          setGovernance({ quotas, limitRanges });
        })
        .finally(() => setGovernanceLoading(false));
    }, [expanded, governance, governanceLoading, context, name]);

    const Chevron = expanded ? ChevronDown : ChevronRight;

    return h(
      React.Fragment,
      null,
      h(
        Tr,
        { onClick: onToggle, selected: expanded },
        h(
          Td,
          { strong: true },
          h(
            'span',
            { className: 'nw-name' },
            h(Chevron, {
              size: 14,
              className: 'nw-name__chevron',
              'aria-hidden': true,
            }),
            h('span', { className: 'truncate' }, name),
            system
              ? h(
                  Badge,
                  { variant: 'purple', title: 'System namespace' },
                  'system'
                )
              : null
          )
        ),
        h(
          Td,
          null,
          h(
            Badge,
            { variant: PHASE_VARIANT[phase] ?? 'neutral', dot: true },
            phase
          )
        ),
        h(Td, { align: 'right' }, counts.pods ?? '—'),
        h(Td, { align: 'right' }, counts.deployments ?? '—'),
        h(Td, { align: 'right' }, counts.services ?? '—'),
        h(Td, { align: 'right', mono: true, muted: true }, ageString(created))
      ),
      expanded
        ? h(
            'tr',
            { className: 'nw-detail-row' },
            h(
              Td,
              { colSpan: 6 },
              h(
                'div',
                { className: 'nw-detail' },
                h(
                  DetailSection,
                  { icon: h(Tag, { size: 14 }), title: 'Labels' },
                  Object.keys(labels).length > 0
                    ? h(LabelChips, { labels })
                    : emptyText('No labels')
                ),
                h(
                  DetailSection,
                  { icon: h(Shield, { size: 14 }), title: 'Annotations' },
                  annotations.length > 0
                    ? h(KeyValues, { rows: annotations.slice(0, 6) })
                    : emptyText('No annotations')
                ),
                h(
                  DetailSection,
                  { icon: h(Clock, { size: 14 }), title: 'Created' },
                  h(
                    'p',
                    { className: 'nw-detail__text' },
                    created ? new Date(created).toLocaleString() : '—'
                  )
                ),
                h(
                  DetailSection,
                  {
                    icon: h(Box, { size: 14 }),
                    title: 'Resource Quotas & Limits',
                  },
                  h(Governance, { loading: governanceLoading, governance })
                )
              )
            )
          )
        : null
    );
  }

  // ---------------------------------------------------------------------------
  // Main Page
  // ---------------------------------------------------------------------------

  function NamespaceWatcherPage() {
    const [namespaces, setNamespaces] = useState([]);
    const [resourceCounts, setResourceCounts] = useState({});
    const [loading, setLoading] = useState(true);
    const [countsLoading, setCountsLoading] = useState(false);
    const [error, setError] = useState(null);
    const [search, setSearch] = useState('');
    const [showSystem, setShowSystem] = useState(false);
    const [expandedRow, setExpandedRow] = useState(null);
    const [lastSync, setLastSync] = useState(null);
    const [context, setContext] = useState(null);
    const intervalRef = useRef(null);

    const fetchData = useCallback(async () => {
      try {
        setLoading(true);
        setError(null);

        const ctx = await window.k8sPlugin.kubernetes.getCurrentContext();
        setContext(ctx);

        const list = await window.k8sPlugin.kubernetes.getResources({
          contextName: ctx,
          resourceType: 'namespaces',
          namespace: 'all',
        });
        setNamespaces(Array.isArray(list) ? list : []);
        setLastSync(new Date().toISOString());
      } catch (err) {
        setError(err.message || 'Unexpected error');
      } finally {
        setLoading(false);
      }
    }, []);

    // Fetch resource counts for each namespace (pods, deployments, services)
    const fetchCounts = useCallback(async (nsList, ctx) => {
      if (!nsList.length || !ctx) return;
      setCountsLoading(true);
      try {
        const [pods, deployments, services] = await Promise.all([
          listResourcesOrNull({
            contextName: ctx,
            resourceType: 'pods',
            namespace: 'all',
          }),
          listResourcesOrNull({
            contextName: ctx,
            resourceType: 'deployments',
            namespace: 'all',
          }),
          listResourcesOrNull({
            contextName: ctx,
            resourceType: 'services',
            namespace: 'all',
          }),
        ]);

        const inNamespace = (list, name) =>
          list === null
            ? null
            : list.filter((r) => r.metadata?.namespace === name).length;
        const counts = {};
        for (const ns of nsList) {
          const name = ns.metadata?.name;
          if (!name) continue;
          counts[name] = {
            pods: inNamespace(pods, name),
            deployments: inNamespace(deployments, name),
            services: inNamespace(services, name),
          };
        }
        setResourceCounts(counts);
      } catch {
        // counts are optional — silently ignore
      } finally {
        setCountsLoading(false);
      }
    }, []);

    useEffect(() => {
      fetchData();
      return () => {
        if (intervalRef.current) clearInterval(intervalRef.current);
      };
    }, [fetchData]);

    // Load settings and set up auto-refresh
    useEffect(() => {
      // The settings can arrive after the page is gone; a timer started then
      // would never be cleared.
      let cancelled = false;
      (async () => {
        try {
          const settings = (await window.k8sPlugin.settings.get()) ?? {};
          if (cancelled) return;
          if (settings.showSystemNamespaces !== undefined) {
            setShowSystem(settings.showSystemNamespaces);
          }
          const refreshSecs = settings.refreshInterval ?? 30;
          if (intervalRef.current) clearInterval(intervalRef.current);
          intervalRef.current = setInterval(fetchData, refreshSecs * 1000);
        } catch {
          // settings optional
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [fetchData]);

    // Fetch resource counts once namespaces and context are known
    useEffect(() => {
      if (namespaces.length > 0 && context) {
        fetchCounts(namespaces, context);
      }
    }, [namespaces, context, fetchCounts]);

    const filtered = useMemo(() => {
      let list = namespaces;
      if (!showSystem)
        list = list.filter((ns) => !isSystemNamespace(ns.metadata?.name ?? ''));
      if (search.trim()) {
        const q = search.toLowerCase();
        list = list.filter((ns) =>
          (ns.metadata?.name ?? '').toLowerCase().includes(q)
        );
      }
      return list;
    }, [namespaces, showSystem, search]);

    const stats = useMemo(() => {
      const total = namespaces.length;
      const active = namespaces.filter(
        (ns) => ns.status?.phase === 'Active'
      ).length;
      const terminating = namespaces.filter(
        (ns) => ns.status?.phase === 'Terminating'
      ).length;
      const system = namespaces.filter((ns) =>
        isSystemNamespace(ns.metadata?.name ?? '')
      ).length;
      return { total, active, terminating, system };
    }, [namespaces]);

    function toggleRow(name) {
      setExpandedRow((prev) => (prev === name ? null : name));
    }

    // --- Render ---

    const header = h(PageHeader, {
      title: 'Namespace Watcher',
      subtitle: context
        ? `Namespaces in ${context}`
        : 'Namespaces in the current context',
      icon: h(Eye, { size: 20 }),
      tone: 'primary',
      actions: h(
        React.Fragment,
        null,
        h(
          Button,
          {
            variant: 'secondary',
            size: 'sm',
            className: 'nw-toggle',
            'aria-pressed': showSystem,
            title: 'Include kube-system and the other system namespaces',
            icon: h(Shield, { size: 14 }),
            onClick: () => setShowSystem((v) => !v),
          },
          'Show system'
        ),
        h(
          Button,
          {
            variant: 'secondary',
            size: 'sm',
            loading,
            icon: h(RefreshCw, { size: 14 }),
            onClick: fetchData,
          },
          'Refresh'
        )
      ),
    });

    let body;
    if (loading && namespaces.length === 0) {
      body = h(LoadingState, { label: 'Loading namespaces…' });
    } else if (error) {
      body = h(ErrorState, {
        title: 'Failed to load namespaces',
        message: error,
        onRetry: fetchData,
      });
    } else {
      body = h(
        React.Fragment,
        null,
        h(
          StatGrid,
          { columns: 4 },
          h(StatCard, {
            label: 'Total',
            value: stats.total,
            hint: `${filtered.length} shown`,
            icon: h(Layers, { size: 20 }),
            tone: 'primary',
          }),
          h(StatCard, {
            label: 'Active',
            value: stats.active,
            icon: h(CheckCircle2, { size: 20 }),
            tone: 'success',
          }),
          h(StatCard, {
            label: 'Terminating',
            value: stats.terminating,
            icon: h(AlertTriangle, { size: 20 }),
            tone: stats.terminating > 0 ? 'warning' : 'neutral',
          }),
          h(StatCard, {
            label: 'System',
            value: stats.system,
            icon: h(Shield, { size: 20 }),
            tone: 'purple',
          })
        ),
        h(
          Toolbar,
          {
            end: h(
              React.Fragment,
              null,
              countsLoading
                ? h(
                    'span',
                    { className: 'nw-meta' },
                    h(Loader2, { size: 12, className: 'animate-spin' }),
                    'Loading counts…'
                  )
                : null,
              // The list shows only after a load that set lastSync.
              h(
                'span',
                { className: 'nw-meta' },
                `Last sync: ${new Date(lastSync).toLocaleTimeString()}`
              )
            ),
          },
          h(SearchInput, {
            value: search,
            onChange: setSearch,
            onClear: () => setSearch(''),
            placeholder: 'Search namespaces…',
            ariaLabel: 'Search namespaces',
            className: 'max-w-md',
          })
        ),
        h(
          Card,
          { padding: 'none' },
          h(
            Table,
            null,
            h(
              THead,
              null,
              h(
                'tr',
                null,
                h(Th, null, 'Name'),
                h(Th, null, 'Phase'),
                h(Th, { align: 'right' }, 'Pods'),
                h(Th, { align: 'right' }, 'Deployments'),
                h(Th, { align: 'right' }, 'Services'),
                h(Th, { align: 'right' }, 'Age')
              )
            ),
            h(
              TBody,
              null,
              filtered.length === 0
                ? h(
                    'tr',
                    null,
                    h(
                      'td',
                      { colSpan: 6, className: 'ui-table__empty' },
                      h(EmptyState, {
                        compact: true,
                        icon: h(Globe, { size: 32 }),
                        title: search
                          ? 'No namespaces match your search'
                          : 'No namespaces found',
                      })
                    )
                  )
                : filtered.map((ns) => {
                    const name = ns.metadata?.name;
                    return h(NamespaceRow, {
                      key: name,
                      ns,
                      expanded: expandedRow === name,
                      onToggle: () => toggleRow(name),
                      resourceCounts,
                      context,
                    });
                  })
            )
          )
        )
      );
    }

    return h(Page, null, header, body);
  }

  // ---------------------------------------------------------------------------
  // Register
  // ---------------------------------------------------------------------------

  pluginUIRegistry.registerPage({
    id: 'namespace-watcher',
    component: NamespaceWatcherPage,
  });
})();
