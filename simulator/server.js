#!/usr/bin/env node
/**
 * Local VPN service simulator.
 *
 * Zero-dependency HTTP server that pretends to be a third-party VPN client
 * running on the user's machine. An IXON UI component (served over HTTPS)
 * calls it to prove a portal page can drive a local service.
 *
 * API contract:
 *   POST /connect     -> starts connecting, returns the current status
 *                        device id via ?vpn_device_id=... or JSON body {"vpn_device_id": "..."}
 *   POST /disconnect  -> starts disconnecting, returns the current status
 *   GET  /status      -> {"state": "connected" | "disconnected" | "connecting" | "disconnecting", ...}
 *
 * Usage: node server.js [--port 8787] [--delay 1500] [--host 127.0.0.1]
 *   PORT / DELAY_MS / HOST environment variables work too.
 */
'use strict';

const http = require('node:http');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const PORT = Number(arg('port', process.env.PORT || 8787));
// Default: loopback only (IPv4 and IPv6, since macOS may resolve localhost to ::1).
const HOST = arg('host', process.env.HOST || '');
// Time spent in the transient "connecting" / "disconnecting" states.
const DELAY_MS = Number(arg('delay', process.env.DELAY_MS || 1500));

let state = 'disconnected';
let since = new Date().toISOString();
let connectedAt = null;
let deviceId = null; // vpn_device_id of the asset the VPN is connected to
let timer = null;

function setState(next) {
  state = next;
  since = new Date().toISOString();
  connectedAt = next === 'connected' ? since : next === 'disconnected' ? null : connectedAt;
  if (next === 'disconnected') deviceId = null;
  log(`state -> ${next}`);
}

function transition(transient, target) {
  clearTimeout(timer);
  setState(transient);
  timer = setTimeout(() => setState(target), DELAY_MS);
}

function status() {
  const body = { state, since };
  if (deviceId && state !== 'disconnected') body.vpnDeviceId = deviceId;
  if (state === 'connected') {
    body.connectedAt = connectedAt;
    body.uptimeSeconds = Math.floor((Date.now() - Date.parse(connectedAt)) / 1000);
    // Fake tunnel details, for realism in the demo.
    body.server = 'vpn-eu-west-1.example.net';
    body.virtualIp = '10.8.0.42';
  }
  return body;
}

function log(msg) {
  console.log(`${new Date().toISOString()}  ${msg}`);
}

function corsHeaders(req) {
  const headers = {
    // Reflect the caller's origin so any portal domain (branded or not) works.
    'Access-Control-Allow-Origin': req.headers.origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || 'Content-Type',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin, Access-Control-Request-Headers',
  };
  // Chrome Private Network Access preflight (public HTTPS page -> localhost).
  if (req.headers['access-control-request-private-network'] === 'true') {
    headers['Access-Control-Allow-Private-Network'] = 'true';
  }
  return headers;
}

function send(req, res, code, body) {
  res.writeHead(code, { ...corsHeaders(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

const routes = {
  'POST /connect': (params) => {
    const id = params.vpn_device_id || params.vpnDeviceId || null;
    log(`connect requested  vpn_device_id=${id ?? '-'}`);
    if (id && id !== deviceId && (state === 'connected' || state === 'connecting')) {
      // Switching device: reconnect to the new one.
      deviceId = id;
      transition('connecting', 'connected');
      return status();
    }
    if (id) deviceId = id;
    if (state !== 'connected' && state !== 'connecting') transition('connecting', 'connected');
    return status();
  },
  'POST /disconnect': () => {
    if (state !== 'disconnected' && state !== 'disconnecting') transition('disconnecting', 'disconnected');
    return status();
  },
  'GET /status': status,
  'GET /': () => ({
    service: 'vpn-simulator',
    endpoints: ['POST /connect', 'POST /disconnect', 'GET /status'],
  }),
};

// Collects parameters from the query string and from a JSON or form body.
function readParams(req, url) {
  const params = Object.fromEntries(url.searchParams);
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { if (raw.length < 1e5) raw += c; });
    req.on('end', () => {
      raw = raw.trim();
      if (raw.startsWith('{')) {
        try { Object.assign(params, JSON.parse(raw)); } catch { log(`ignoring invalid JSON body: ${raw.slice(0, 80)}`); }
      } else if (raw) {
        Object.assign(params, Object.fromEntries(new URLSearchParams(raw)));
      }
      for (const k of Object.keys(params)) if (params[k] != null) params[k] = String(params[k]);
      resolve(params);
    });
  });
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(req));
    return res.end();
  }

  const handler = routes[`${req.method} ${path}`];
  if (path !== '/status') log(`${req.method} ${path}  origin=${req.headers.origin || '-'}`);

  if (handler) return send(req, res, 200, handler(await readParams(req, url)));
  const known = Object.keys(routes).some((k) => k.endsWith(` ${path}`));
  send(req, res, known ? 405 : 404, { error: known ? 'Method not allowed' : 'Not found' });
}

function listen(host) {
  const server = http.createServer(handle);
  server.on('error', (err) => {
    // IPv6 may be unavailable; IPv4 loopback alone is enough.
    if (host === '::1') return log(`skipping ${host}: ${err.code}`);
    console.error(err.message);
    process.exit(1);
  });
  server.listen(PORT, host);
  return server;
}

const servers = (HOST ? [HOST] : ['127.0.0.1', '::1']).map(listen);
log(`VPN simulator listening on http://localhost:${PORT}  (transition delay ${DELAY_MS} ms)`);

process.on('SIGINT', () => {
  log('shutting down');
  servers.forEach((s) => s.close());
  process.exit(0);
});
