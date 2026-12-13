/* Static preview shim — lets the exported board run on a plain static host
 * (GitHub Pages / any CDN) with no backend.
 *
 *  GET  /api/board                -> data/board.json  (snapshot exported from the live app)
 *  POST /api/work/{id}/step etc.  -> 501 with a clear message (needs the FastAPI backend)
 *  POST /api/chat                 -> canned local reply (no API key in the browser, ever)
 *
 * Loaded BEFORE app.js so every fetch() call resolves here first.
 */
(function () {
  'use strict';

  const OFFLINE = (what) => ({
    ok: false,
    status: 501,
    text: async () => JSON.stringify({
      detail: `${what} needs the live IRIS backend (server.py). This page is a static preview — ` +
              `run the app locally or deploy server.py to enable writes.`,
    }),
  });

  function jsonResponse(obj, status = 200) {
    const body = JSON.stringify(obj);
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => body,
      json: async () => obj,
      headers: { get: () => 'application/json' },
    };
  }

  const realFetch = window.fetch.bind(window);

  window.fetch = async function (input, init = {}) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    const path = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0];

    if (path === '/api/board' && method === 'GET') {
      try {
        const res = await realFetch('data/board.json', { cache: 'no-store' });
        const data = await res.json();
        return jsonResponse(data);
      } catch (err) {
        return jsonResponse({ columns: { queued: [], running: [], blocked: [], done: [] },
                              step_definitions: {}, counts: {},
                              _error: 'board.json not found next to index.html' }, 500);
      }
    }

    if (path === '/health' && method === 'GET') {
      return jsonResponse({ status: 'ok', db: 'snapshot', chat: 'not_configured' });
    }

    if (path.startsWith('/api/chat')) {
      return { ok: false, status: 501, body: null, text: async () => 'static-preview' };
    }

    if (path.startsWith('/api/')) return OFFLINE(path);

    return realFetch(input, init);
  };

  /* Chat has its own streaming reader — intercept it so the UI degrades gracefully
   * instead of throwing "Could not reach the assistant". */
  document.addEventListener('DOMContentLoaded', () => {
    const hint = document.createElement('div');
    hint.className = 'static-banner';
    hint.innerHTML = 'Static preview — read-only board snapshot. Writes &amp; chat need the live backend.';
    document.body.appendChild(hint);
  });
})();
