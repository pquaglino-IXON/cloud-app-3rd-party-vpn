# Third-party VPN control from the IXON portal (POC)

> **Workshop solution.** This is a proof of concept built during a workshop. It is **not an
> official IXON product** and is **not maintained or supported by IXON**. Use it as a starting
> point, at your own risk.

## Purpose

Show that a custom UI Component on an IXON portal page can drive an external service that
runs locally on the user's PC or Mac. The example use case is a **third-party VPN solution**:
from a device card or page in the IXON portal, the user starts and stops a VPN connection
handled by a client installed on their own machine.

The repository contains two parts:

| Folder | What it is |
|---|---|
| [`3rd-party-vpn/`](3rd-party-vpn/) | IXON UI Component workspace (Svelte). The component shows one **Connect / Disconnect** button and a status log. |
| [`simulator/`](simulator/) | Zero-dependency Node.js HTTP server that stands in for the local third-party VPN client. |

### How it works

```
IXON portal (browser, HTTPS)                        User's PC / Mac
┌─────────────────────────────────┐  HTTP on   ┌────────────────────────────┐
│ UI Component                    │ localhost  │ Local service (simulator)  │
│  Connect    → POST /connect     │ ─────────▶ │  http://localhost:8787     │
│  Disconnect → POST /disconnect  │            │                            │
│  every 1 s  → GET  /status      │ ◀───────── │  {"state": "connected"}    │
└─────────────────────────────────┘            └────────────────────────────┘
```

- The component reads a **device ID** from the custom property `comVpnDeviceId`
  (shown in IXON as "vpn_device_id") of the asset the page or card belongs to, and passes it
  as `POST /connect?vpn_device_id=<value>`. Both names are constants at the top of
  `3rd-party-vpn/components/3rd-party-vpn/3rd-party-vpn.svelte`.
- The button label and colour follow the state reported by `GET /status`
  (`disconnected`, `connecting`, `connected`, `disconnecting`); colours come from the portal
  theme.
- The address of the local service is a component input ("Local service URL", default
  `http://localhost:8787`).

## Limitations

This is a POC. In particular:

- **The simulator does not talk to any real VPN.** It only receives the commands from the
  component, logs them and simulates the state changes.
- **Browser support:** tested with Chrome. On first use Chrome asks permission for the portal
  to access devices on the local network: the user must click **Allow**. Safari usually blocks
  calls from an HTTPS page to `http://localhost`.
- **No authentication** between the component and the local service: any web page the
  user opens could call the local service. The simulator only listens on loopback.
- The device online/offline status is not shown, because it is not available to the
  component at the moment.
- State is kept in memory; nothing is persisted and nothing is logged to disk.

## Requirements

- An IXON Cloud company with a plan that includes the **App Engine** licence: it is required
  to deploy and publish a custom UI Component to the portal.
- To place the component on **device cards**, a plan that includes the **Card view** licence.
- The "Develop apps" permission on your IXON account.
- Node.js 20.19+ or 22.12+ for building the component; Node.js 18+ for the simulator.
- Google Chrome for the demo.

## Installation

### 1. UI Component

Background reading on IXON UI Components:
[Getting started](https://developer.ixon.cloud/docs/getting-started-ui-components)

```sh
cd 3rd-party-vpn
npm install
npx cdk login                       # your own IXON credentials, stored in .accesstoken
```

Create a UI Component template in IXON Studio, then set its company and template IDs under
`runner.deploy` in `cdk.config.json`. Then build, deploy and publish:

```sh
npx cdk build 3rd-party-vpn
npx cdk deploy 3rd-party-vpn
npx cdk publish 3rd-party-vpn --latest
```

Bump `version` in `components/3rd-party-vpn/manifest.json` before every deploy.

Finally, add the component to a page or a device card of an asset that has the
`comVpnDeviceId` custom property set. Without it, the Connect button stays disabled.

To try the component locally: `npx cdk simulate 3rd-party-vpn` (the asset property is not
available in the CDK simulator, so Connect stays disabled there).

### 2. Local service (simulator)

On the user's PC or Mac:

```sh
cd simulator
node server.js          # listens on http://localhost:8787
```

See [`simulator/README.md`](simulator/README.md) for options, API and browser notes.

## TODO

- [ ] **Connect to the real VPN.** The simulator receives and shows the commands sent by the
      component running in the IXON portal, but the communication with the third-party VPN
      service still has to be implemented.
- [ ] **Run as a service/daemon.** The local service should be installed as a system service
      (launchd on macOS, a Windows service, systemd on Linux) that starts with the operating
      system.
- [ ] **Credentials.** Decide how to manage the credentials for the third-party VPN service
      (for example the OS keychain / credential manager)
- [ ] **Connection logs.** Decide how and where to store connection logs (who connected to
      which device, when, for how long).

## Disclaimer

Workshop solution, provided as is. Not an official IXON product and not maintained by IXON.
