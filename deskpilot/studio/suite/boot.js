'use strict';
// Report page errors to ~/.deskpilot/editors-errors.log so they can be found and fixed.
(() => {
  let sent = 0;
  const report = (msg) => { if (sent++ < 50) Studio.api('log_error', String(msg).slice(0, 2000)).catch(() => {}); };
  window.addEventListener('error', (e) => report(`${e.message} at ${(e.filename || '').split('/').pop()}:${e.lineno}:${e.colno}`));
  window.addEventListener('unhandledrejection', (e) => report('Unhandled: ' + ((e.reason && (e.reason.stack || e.reason.message)) || e.reason)));
})();
Studio.boot();
