(function () {
  /**
   * Resource Monitor — Renderer
   *
   * The Pod Monitor page, the "Live Pulse" dashboard widget, the Cluster
   * Details modal and the Inspect Pod resource action, built from the app's
   * K8sUI kit so they look like Shoal's own pages in the light and the dark
   * theme. The page lists the pods of the current context like the cluster
   * view's pods table, with live CPU and memory when the cluster has
   * metrics-server.
   *
   * Data comes from the host through window.k8sPlugin.kubernetes (resolves
   * with plain data, throws on failure).
   */

  const { React, K8sUI, pluginUIRegistry, LucideIcons } = window;
  const { useState, useEffect, useMemo } = React;
  const h = React.createElement;
  const {
    Page,
    PageHeader,
    Button,
    Chip,
    StatGrid,
    StatCard,
    Toolbar,
    SearchInput,
    Card,
    DataTable,
    StatusBadge,
    EmptyState,
    ErrorState,
    LoadingState,
    ModalLayout,
  } = K8sUI;
  const {
    Activity,
    AlertCircle,
    Box,
    CheckCircle2,
    Clock,
    Info,
    RefreshCw,
    Server,
  } = LucideIcons;

  // ---------------------------------------------------------------------------
  // Pod helpers
  // ---------------------------------------------------------------------------

  /** A pod can come without a status (or a phase) just after it is created. */
  const phaseOf = (pod) => pod.status?.phase ?? 'Unknown';

  /** Badge colour of a phase, as in the cluster view's pods table. */
  function phaseVariant(phase) {
    if (phase === 'Running' || phase === 'Succeeded') return 'success';
    if (phase === 'Pending') return 'warning';
    return 'error';
  }

  const restartsOf = (pod) =>
    (pod.status?.containerStatuses ?? []).reduce(
      (sum, c) => sum + (c.restartCount ?? 0),
      0
    );

  /** "1/2" ready containers, and which ones, as kubectl shows it. */
  function readiness(pod) {
    const containers = pod.status?.containerStatuses ?? [];
    const ready = containers.filter((c) => c.ready).length;
    return {
      text: containers.length ? `${ready}/${containers.length}` : '—',
      detail: containers
        .map((c) => `${c.name}: ${c.ready ? 'ready' : 'not ready'}`)
        .join(', '),
    };
  }

  function podColumns(metricsByPod) {
    const usage = (pod) =>
      metricsByPod[`${pod.metadata?.namespace}/${pod.metadata?.name}`];
    return [
      {
        key: 'name',
        header: 'Name',
        strong: true,
        render: (pod) => pod.metadata?.name,
      },
      {
        key: 'namespace',
        header: 'Namespace',
        muted: true,
        render: (pod) => pod.metadata?.namespace ?? '—',
      },
      {
        key: 'status',
        header: 'Status',
        render: (pod) =>
          h(StatusBadge, {
            label: phaseOf(pod),
            variant: phaseVariant(phaseOf(pod)),
          }),
      },
      {
        key: 'ready',
        header: 'Ready',
        render: (pod) => {
          const { text, detail } = readiness(pod);
          return h('span', { title: detail }, text);
        },
      },
      {
        key: 'restarts',
        header: 'Restarts',
        align: 'right',
        render: restartsOf,
      },
      {
        key: 'cpu',
        header: 'CPU',
        align: 'right',
        mono: true,
        render: (pod) => {
          const u = usage(pod);
          return u ? `${u.cpuMillicores}m` : '—';
        },
      },
      {
        key: 'memory',
        header: 'Memory',
        align: 'right',
        mono: true,
        render: (pod) => {
          const u = usage(pod);
          return u ? `${Math.round(u.memoryMi)} Mi` : '—';
        },
      },
      {
        key: 'ip',
        header: 'Network IP',
        mono: true,
        muted: true,
        render: (pod) => pod.status?.podIP || '—',
      },
    ];
  }

  // ---------------------------------------------------------------------------
  // Page
  // ---------------------------------------------------------------------------

  function ResourceMonitorPage() {
    const [pods, setPods] = useState([]);
    const [metricsByPod, setMetricsByPod] = useState({});
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [refreshCount, setRefreshCount] = useState(0);
    const [searchTerm, setSearchTerm] = useState('');
    const [currentContext, setCurrentContext] = useState(null);

    const fetchPods = async () => {
      try {
        setLoading(true);
        setError(null);

        const context = await window.k8sPlugin.kubernetes.getCurrentContext();
        setCurrentContext(context);

        const list = await window.k8sPlugin.kubernetes.getPods(context);
        setPods(Array.isArray(list) ? list : []);

        // Live usage from metrics-server: optional, the page works without it
        try {
          const metrics = await window.k8sPlugin.kubernetes.getPodMetrics({
            contextName: context,
            namespace: 'all',
          });
          const map = {};
          for (const m of metrics ?? []) {
            map[`${m.namespace}/${m.name}`] = m;
          }
          setMetricsByPod(map);
        } catch {
          // no metrics-server in this cluster
        }
      } catch (err) {
        setError(err.message || 'An unknown error occurred');
      } finally {
        setLoading(false);
      }
    };

    useEffect(() => {
      fetchPods();
      const interval = setInterval(() => setRefreshCount((c) => c + 1), 30000);
      return () => clearInterval(interval);
    }, [refreshCount]);

    const refresh = () => setRefreshCount((c) => c + 1);

    // Name, namespace or phase, as the search box says. A pod can come
    // without a status (or a phase) for a moment after it is created.
    const filteredPods = useMemo(() => {
      const query = searchTerm.toLowerCase();
      return pods.filter((pod) =>
        [pod.metadata?.name, pod.metadata?.namespace, pod.status?.phase].some(
          (field) => (field ?? '').toLowerCase().includes(query)
        )
      );
    }, [pods, searchTerm]);

    const stats = useMemo(
      () => ({
        total: pods.length,
        running: pods.filter((p) => p.status?.phase === 'Running').length,
        pending: pods.filter((p) => p.status?.phase === 'Pending').length,
        failed: pods.filter(
          (p) => p.status?.phase === 'Failed' || p.status?.phase === 'Unknown'
        ).length,
      }),
      [pods]
    );

    const columns = useMemo(() => podColumns(metricsByPod), [metricsByPod]);

    const header = h(PageHeader, {
      title: 'Pod Monitor',
      subtitle: 'Pods in the current context, with live CPU and memory',
      icon: h(Activity, { size: 20 }),
      tone: 'success',
      actions: h(
        React.Fragment,
        null,
        h(
          Chip,
          { icon: h(Server, { size: 12 }), mono: true },
          currentContext || 'No context'
        ),
        // Opens a sandboxed modal (rendered in its own frame).
        h(
          Button,
          {
            'data-testid': 'rm-open-details',
            variant: 'secondary',
            size: 'sm',
            icon: h(Info, { size: 14 }),
            onClick: () =>
              window.k8sPlugin.ui.showModal('rm-details', {
                total: stats.total,
                running: stats.running,
              }),
          },
          'Cluster Details'
        ),
        h(
          Button,
          {
            variant: 'secondary',
            size: 'sm',
            loading,
            icon: h(RefreshCw, { size: 14 }),
            onClick: refresh,
          },
          'Refresh'
        )
      ),
    });

    if (loading && pods.length === 0) {
      return h(Page, null, header, h(LoadingState, { label: 'Loading pods…' }));
    }

    return h(
      Page,
      null,
      header,
      h(
        StatGrid,
        { columns: 4 },
        h(StatCard, {
          label: 'Total pods',
          value: stats.total,
          icon: h(Box, { size: 20 }),
          tone: 'primary',
        }),
        h(StatCard, {
          label: 'Running',
          value: stats.running,
          icon: h(CheckCircle2, { size: 20 }),
          tone: 'success',
        }),
        h(StatCard, {
          label: 'Pending',
          value: stats.pending,
          icon: h(Clock, { size: 20 }),
          tone: 'warning',
        }),
        h(StatCard, {
          label: 'Unhealthy',
          value: stats.failed,
          icon: h(AlertCircle, { size: 20 }),
          tone: 'error',
        })
      ),
      h(
        Toolbar,
        null,
        h(SearchInput, {
          value: searchTerm,
          onChange: setSearchTerm,
          onClear: () => setSearchTerm(''),
          placeholder: 'Search by pod name, namespace or status…',
          ariaLabel: 'Search pods',
          className: 'max-w-lg',
        })
      ),
      error
        ? h(ErrorState, {
            title: 'Failed to load pods',
            message: error,
            onRetry: refresh,
          })
        : h(
            Card,
            { padding: 'none' },
            h(DataTable, {
              className: 'pm-pods',
              columns,
              rows: filteredPods,
              rowKey: (pod) =>
                `${pod.metadata?.namespace}/${pod.metadata?.name}`,
              empty: h(EmptyState, {
                compact: true,
                icon: h(Box, { size: 32 }),
                title: searchTerm ? 'No pods match your search' : 'No pods',
                description: searchTerm
                  ? 'Try another name, namespace or status.'
                  : 'The current context has no pods.',
              }),
            })
          )
    );
  }

  // ---------------------------------------------------------------------------
  // Dashboard widget
  // ---------------------------------------------------------------------------

  const SPARK_SAMPLES = 20;
  const SPARK_WIDTH = 64;
  const SPARK_HEIGHT = 18;

  /** A line of the last CPU samples, in the primary colour. */
  function Sparkline({ values }) {
    if (values.length < 2) return null;
    const width = SPARK_WIDTH;
    const height = SPARK_HEIGHT;
    const max = Math.max(...values, 1);
    const step = width / (values.length - 1);
    const points = values
      .map(
        (v, i) =>
          `${(i * step).toFixed(1)},${(height - (v / max) * (height - 2) - 1).toFixed(1)}`
      )
      .join(' ');
    return h(
      'svg',
      { width, height, 'aria-hidden': true, className: 'pm-sparkline' },
      h('polyline', {
        points,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinejoin: 'round',
        strokeLinecap: 'round',
      })
    );
  }

  /** What the widget says when the pods could not be read. */
  function widgetProblem(err) {
    const reason = err?.message ?? String(err);
    return /current-context is not set/.test(reason)
      ? 'No active context'
      : `Could not read the pods: ${reason}`;
  }

  function PodCountWidget() {
    // Null until the pods were read: zeros would say that there are none.
    const [stats, setStats] = useState(null);
    const [problem, setProblem] = useState(null);
    const [cpuHistory, setCpuHistory] = useState([]);

    useEffect(() => {
      const update = async () => {
        try {
          const ctx = await window.k8sPlugin.kubernetes.getCurrentContext();
          const list = await window.k8sPlugin.kubernetes.getPods(ctx);
          const pods = Array.isArray(list) ? list : [];
          // Guard status/phase: pods can momentarily lack a status.phase, and
          // one missing field must not throw and blank the whole widget.
          const phase = (p) => p?.status?.phase;
          setStats({
            total: pods.length,
            running: pods.filter((p) => phase(p) === 'Running').length,
            unhealthy: pods.filter(
              (p) => phase(p) === 'Failed' || phase(p) === 'Unknown'
            ).length,
          });
          setProblem(null);

          // Cluster-wide CPU sample for the sparkline. Without a metrics-server
          // the list is empty, which is not a cluster that uses no CPU.
          const metrics = await window.k8sPlugin.kubernetes
            .getPodMetrics({ contextName: ctx, namespace: 'all' })
            .catch(() => null);
          setCpuHistory((prev) =>
            metrics?.length > 0
              ? [
                  ...prev,
                  metrics.reduce((sum, m) => sum + (m.cpuMillicores ?? 0), 0),
                ].slice(-SPARK_SAMPLES)
              : []
          );
        } catch (err) {
          console.error('[Resource Monitor] widget update failed:', err);
          // The figures of before may be of another cluster.
          setStats(null);
          setProblem(widgetProblem(err));
        }
      };
      update();
      const inv = setInterval(update, 15000);
      return () => clearInterval(inv);
    }, []);

    // The host card draws the title and the padding: content only.
    if (problem) {
      return h(
        'p',
        {
          className: 'pm-widget-problem',
          role: 'status',
        },
        problem
      );
    }
    const cpu = `${cpuHistory[cpuHistory.length - 1]}m`;
    const cpuTitle = `Cluster CPU: ${cpu}`;
    return h(
      'div',
      null,
      h(
        StatGrid,
        { compact: true },
        h(StatCard, {
          compact: true,
          label: 'Running',
          value: stats ? `${stats.running} / ${stats.total}` : '–',
          icon: h(Activity, { size: 20 }),
          tone: 'success',
        }),
        h(StatCard, {
          compact: true,
          label: 'Unhealthy',
          value: stats ? stats.unhealthy : '–',
          icon: h(AlertCircle, { size: 20 }),
          tone: stats?.unhealthy > 0 ? 'error' : 'neutral',
        })
      ),
      cpuHistory.length > 0
        ? h(
            'div',
            { className: 'pm-widget-cpu', title: cpuTitle },
            h('span', null, 'Cluster CPU'),
            h('span', { className: 'pm-widget-cpu__value' }, cpu),
            h(Sparkline, { values: cpuHistory })
          )
        : null
    );
  }

  // ---------------------------------------------------------------------------
  // Modals: each renders in its own sandboxed frame and gets its props plus
  // an injected onClose from the host. No host-realm code execution.
  // ---------------------------------------------------------------------------

  const closeButton = (testId, onClose) =>
    h(
      Button,
      {
        'data-testid': testId,
        variant: 'secondary',
        size: 'sm',
        onClick: onClose,
      },
      'Close'
    );

  function ClusterDetailsModal(props) {
    const close = () => props.onClose && props.onClose();
    return h(
      ModalLayout,
      {
        title: 'Cluster Details',
        icon: h(Activity, { size: 20 }),
        onClose: close,
        footer: closeButton('rm-details-close', close),
      },
      h(
        'p',
        {
          'data-testid': 'rm-details-modal',
          className: 'text-sm text-secondary',
        },
        `Running ${props.running ?? 0} of ${props.total ?? 0} pods.`
      )
    );
  }

  // Resource-table action: opens in a modal frame with the clicked resource
  // passed as props. Registered by the same id the manifest declares under
  // extensions.resourceActions.
  function InspectPodModal(props) {
    const pod = props.resource || {};
    const meta = pod.metadata || {};
    const status = pod.status || {};
    const close = () => props.onClose && props.onClose();
    const created = meta.creationTimestamp;
    const rows = [
      ['Namespace', meta.namespace || '—'],
      [
        'Phase',
        status.phase
          ? h(StatusBadge, {
              label: status.phase,
              variant: phaseVariant(status.phase),
            })
          : '—',
      ],
      ['Ready', readiness(pod).text],
      ['Restarts', restartsOf(pod)],
      ['Pod IP', status.podIP || '—'],
      ['Node', pod.spec?.nodeName || '—'],
      ['Created', created ? new Date(created).toLocaleString() : '—'],
    ];
    return h(
      ModalLayout,
      {
        title: meta.name || 'Unknown pod',
        subtitle: 'Pod',
        icon: h(Box, { size: 20 }),
        onClose: close,
        footer: closeButton('rm-inspect-close', close),
      },
      h(
        'dl',
        { 'data-testid': 'rm-inspect-modal', className: 'pm-details' },
        rows.map(([label, value]) =>
          h(
            'div',
            { key: label, className: 'pm-details__row' },
            h('dt', { className: 'pm-details__label' }, label),
            h('dd', { className: 'pm-details__value' }, value)
          )
        )
      )
    );
  }

  // ---------------------------------------------------------------------------
  // Register
  // ---------------------------------------------------------------------------

  pluginUIRegistry.registerPage({
    id: 'resource-monitor',
    component: ResourceMonitorPage,
  });
  pluginUIRegistry.registerWidget({
    id: 'pod-monitor-widget',
    pluginId: 'resource-monitor',
    title: 'Live Pulse',
    size: 'small',
    component: PodCountWidget,
  });
  pluginUIRegistry.registerModal({
    id: 'rm-details',
    component: ClusterDetailsModal,
  });
  pluginUIRegistry.registerResourceAction({
    id: 'rm-inspect',
    component: InspectPodModal,
  });

  console.log('[Resource Monitor] Premium extensions active');
})();
