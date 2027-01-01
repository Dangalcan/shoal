/**
 * Frame Tools Probe: plugin UI.
 *
 * Declares `clipboard` and `downloads`, so its frame gets
 * `allow="clipboard-write"` and `allow-downloads`. The spec clicks Copy and
 * Save and checks the system clipboard and the saved file. The escape-probe
 * fixture has the same buttons without the permissions and expects both
 * refused. Under them, both have the same table of the kit, which offers
 * here what the permissions allow.
 */
(function () {
  var React = window.React;
  // More than the table draws at once
  var ROWS = Array.from({ length: 500 }, function (_, index) {
    return {
      name: index === 0 ? '=1+1' : 'row-' + index,
      ready: true,
      bytes: index,
    };
  });

  function FrameToolsProbePage() {
    return React.createElement(
      'div',
      null,
      React.createElement(
        'button',
        {
          type: 'button',
          onClick: function () {
            navigator.clipboard.writeText('frame-tools-probe: copied');
          },
        },
        'Copy'
      ),
      React.createElement(
        'button',
        {
          type: 'button',
          onClick: function () {
            var blob = new Blob(['frame-tools-probe: saved\n'], {
              type: 'text/plain',
            });
            var link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = 'frame-tools-probe.txt';
            document.body.appendChild(link);
            link.click();
            link.remove();
          },
        },
        'Save'
      ),
      React.createElement(window.K8sUI.DataTable, {
        exportName: 'probe-table',
        columns: [
          { key: 'name', header: 'Name' },
          {
            key: 'status',
            header: 'Status',
            render: function (row) {
              return row.ready ? 'Ready' : 'Waiting';
            },
          },
          {
            key: 'size',
            header: 'Size',
            render: function (row) {
              return React.createElement('i', null, row.bytes + ' B');
            },
            text: function (row) {
              return String(row.bytes);
            },
          },
          {
            key: 'owner',
            header: 'Owner',
            render: function () {
              return React.createElement('b', null, 'jane');
            },
          },
        ],
        rows: ROWS,
        rowKey: function (row) {
          return row.name;
        },
      })
    );
  }

  window.pluginUIRegistry.registerPage({ component: FrameToolsProbePage });
})();
