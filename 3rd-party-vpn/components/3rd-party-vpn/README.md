# 3rd-party-vpn component (POC)

Drives a VPN service running locally on the user's PC/Mac from an IXON portal page.

- **Connect** (single toggle button, shown when not connected) → `POST {baseUrl}/connect?vpn_device_id=<value>`. The value is the custom property
  `comVpnDeviceId` of the page's asset, read with the Resource Data Client
  (`selector: 'Asset'`, `fields: ['custom']`). If the asset has no value, Connect is disabled.
- **Disconnect** (same button, shown when connected or connecting) → `POST {baseUrl}/disconnect`
- **Status** → `GET {baseUrl}/status` every second; the raw response is shown in the log, the
  `state` field (`connected` / `disconnected` / `connecting` / `disconnecting`) drives the button (label and colour).

The local VPN serves one device at a time. The button follows `/status` only when its
`vpnDeviceId` equals this asset's id; when the VPN is busy with another device the component
shows "Connect" plus "VPN in use by another device", and Connect switches the VPN to this device.

`baseUrl` is the manifest input "Local service URL", default `http://localhost:8787`.
Requests have no body and no custom headers (no CORS preflight). Each times out after 3 s;
polling never stacks requests. Errors (service not running, HTTP errors) are shown in red.

## Browser notes

- The IXON portal CSP has `connect-src *`, so fetches to localhost are not blocked by CSP.
- The component is a custom element in the portal document (no iframe), so Chrome's
  Local Network Access applies to the portal origin: on first use Chrome asks the user to
  allow access to devices on the local network / loopback. The fetch sets
  `targetAddressSpace: 'loopback'` so the `http://localhost` call is exempt from mixed-content
  blocking once permitted.
- Use Chrome for the demo; Safari blocks `http://localhost` from HTTPS pages.

## Try it

```sh
node ../simulator/server.js           # from the repo root: node simulator/server.js
npx cdk simulate 3rd-party-vpn
```

## Look

Styled like IXON's own device-card buttons, with colours from the portal theme tokens
(`--uic-primary`, `--uic-on-primary`, `--uic-error`, `--uic-on-background`, `--uic-background`):
Connect uses the primary colour, Disconnect a light error tone, and busy/disabled states the
grey of IXON's disabled buttons. Device online/offline is intentionally not shown.
