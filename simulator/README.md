# VPN simulator

A zero-dependency Node.js HTTP server that pretends to be a third-party VPN client running on
the local machine. It is the counterpart of the `3rd-party-vpn` IXON UI component: the
component, loaded in the IXON portal over HTTPS, calls this server on `localhost` to show
that a portal page can drive a service running on the user's PC/Mac.

## Run

Requires Node.js 18 or newer (no `npm install` needed).

```sh
cd simulator
node server.js            # or: npm start
```

Output:

```
2026-12-09T17:23:17.322Z  VPN simulator listening on http://localhost:8787  (transition delay 1500 ms)
```

Options (flag or environment variable):

| Flag | Env | Default | Meaning |
|---|---|---|---|
| `--port` | `PORT` | `8787` | Port to listen on |
| `--delay` | `DELAY_MS` | `1500` | Time spent in `connecting` / `disconnecting` |
| `--host` | `HOST` | `127.0.0.1` and `::1` | Bind address; loopback only by default |

Stop it with `Ctrl+C`.

## API

Base URL: `http://localhost:8787`

| Method | Path | Effect | Response |
|---|---|---|---|
| `POST` | `/connect` | Goes `connecting`, then `connected` after the delay | Current status |
| `POST` | `/disconnect` | Goes `disconnecting`, then `disconnected` after the delay | Current status |
| `GET` | `/status` | None | Current status |

### Device id on connect

`/connect` takes the `vpn_device_id` of the IXON asset the component sits on. The UI sends it
as a query parameter, which keeps the call a simple CORS request (no preflight):

```
POST /connect?vpn_device_id=<url-encoded value>
```

A JSON body (`{"vpn_device_id": "..."}`) or a form body is accepted too. The id is logged,
and echoed as `vpnDeviceId` in every status body while `connecting`, `connected` or
`disconnecting`; it is cleared on `disconnected`. Calling `/connect` with a different id while
connected reconnects to the new device. Without an id, `/connect` still works.

Calling `/connect` while already connected (or `/disconnect` while disconnected) is a no-op
and returns the current status. Wrong method returns `405`, unknown path `404`.

Status body:

```json
{ "state": "disconnected", "since": "2026-12-09T17:23:19.089Z" }
```

```json
{
  "state": "connected",
  "vpnDeviceId": "ABC-123",
  "since": "2026-12-09T17:23:18.358Z",
  "connectedAt": "2026-12-09T17:23:18.358Z",
  "uptimeSeconds": 42,
  "server": "vpn-eu-west-1.example.net",
  "virtualIp": "10.8.0.42"
}
```

`state` is one of `disconnected`, `connecting`, `connected`, `disconnecting`. Only `state` is
guaranteed; the other fields are for display.

State lives in memory and resets to `disconnected` on restart.

## Calling it from the portal (browser notes)

- **CORS:** every response reflects the request `Origin` in `Access-Control-Allow-Origin`, and
  `OPTIONS` preflights are answered with `204`, allowed methods and requested headers. Any
  portal domain (including branded ones) works.
- **Local network access (Chrome):** preflights carrying
  `Access-Control-Request-Private-Network: true` get
  `Access-Control-Allow-Private-Network: true`. Recent Chrome versions also show a one-time
  permission prompt ("allow this site to access devices on your local network"): click
  **Allow** during the demo.
- **Mixed content:** an HTTPS page may call `http://localhost` in Chrome and Firefox because
  localhost counts as a secure context. Safari tends to block it: use Chrome for the demo.
- **Portal CSP:** if the portal's Content-Security-Policy `connect-src` does not allow
  `http://localhost:8787`, the browser blocks the call before it reaches this server. You will
  see a CSP error in the console and nothing in this server's log.

The server logs every `/connect` and `/disconnect` with its origin (polling of `/status` is not
logged), so you can tell whether the component's calls arrive.

## Quick test

```sh
curl -s localhost:8787/status
curl -s -X POST 'localhost:8787/connect?vpn_device_id=ABC-123'
sleep 2; curl -s localhost:8787/status
curl -s -X POST localhost:8787/disconnect

# Preflight as Chrome sends it from the portal
curl -si -X OPTIONS localhost:8787/connect \
  -H 'Origin: https://portal.ixon.cloud' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Private-Network: true'
```
