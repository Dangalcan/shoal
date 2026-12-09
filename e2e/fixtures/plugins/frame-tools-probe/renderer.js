/**
 * Frame Tools Probe: plugin UI.
 *
 * Declares `clipboard` and `downloads`, so its frame gets
 * `allow="clipboard-write"` and `allow-downloads`. The spec clicks Copy and
 * Save and checks the system clipboard and the saved file. The escape-probe
 * fixture has the same buttons without the permissions and expects both
 * refused.
 */
(function () {
  var React = window.React;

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
      )
    );
  }

  window.pluginUIRegistry.registerPage({ component: FrameToolsProbePage });
})();
