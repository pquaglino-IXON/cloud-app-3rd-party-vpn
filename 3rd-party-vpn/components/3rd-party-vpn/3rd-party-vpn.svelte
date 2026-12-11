<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import type { ComponentContext, ResourceDataClient } from '@ixon-cdk/types';

  let { context }: { context: ComponentContext } = $props();

  const DEFAULT_BASE_URL = 'http://localhost:8787';
  const POLL_INTERVAL_MS = 1000;
  const REQUEST_TIMEOUT_MS = 3000;
  // Custom property of the asset the page belongs to.
  const DEVICE_ID_PROPERTY = 'comVpnDeviceId';
  // Query parameter name agreed with the local service for POST /connect.
  const DEVICE_ID_PARAM = 'vpn_device_id';
  // Field of the /status body naming the device the VPN is busy with.
  const STATUS_DEVICE_ID_FIELD = 'vpnDeviceId';

  // Manifest inputs are read once at first render (they are not reactive).
  let baseUrl: string = $derived(String(context?.inputs?.baseUrl || DEFAULT_BASE_URL)
    .trim()
    .replace(/\/+$/, ''));

  type Reachability = 'unknown' | 'ok' | 'error';

  let reachability = $state<Reachability>('unknown');
  let vpnState: string | null = $state(null);
  // Device the local VPN is currently busy with, as reported by /status.
  let statusDeviceId: string | null = $state(null);
  let rawStatus = $state('');
  let statusError = $state('');
  let lastUpdate: Date | null = $state(null);

  let pendingAction: 'connect' | 'disconnect' | null = $state(null);
  let actionResult = $state('');
  let actionError = $state(false);

  // 'loading' until the asset query answers; 'missing' when the page has no
  // asset or the asset has no value for the property.
  let deviceIdState = $state<'loading' | 'ok' | 'missing' | 'error'>('loading');
  let vpnDeviceId: string | null = $state(null);
  let resourceClient: ResourceDataClient | undefined;
  let cancelAssetQuery: (() => void) | undefined;

  let timer: ReturnType<typeof setInterval> | undefined;
  let polling = false;

  async function request(method: 'GET' | 'POST', path: string): Promise<{ ok: boolean; status: number; body: string }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      // No custom headers and no body: keeps the request as simple as possible
      // (the simulator still has to answer the Private Network Access preflight).
      const init = {
        method,
        signal: controller.signal,
        cache: 'no-store',
        // Chrome Local Network Access: declares the target as loopback so an
        // HTTPS page may call http://localhost once the user grants the
        // "local network" permission. Ignored by browsers that don't know it.
        ...(isLoopback(baseUrl) ? { targetAddressSpace: 'loopback' } : {}),
      } as RequestInit;
      const res = await fetch(`${baseUrl}${path}`, init);
      const body = await res.text();
      return { ok: res.ok, status: res.status, body };
    } finally {
      clearTimeout(timeout);
    }
  }

  function isLoopback(url: string): boolean {
    try {
      const host = new URL(url).hostname;
      return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || host.startsWith('127.');
    } catch {
      return false;
    }
  }

  function describeError(err: unknown): string {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return `Timeout after ${REQUEST_TIMEOUT_MS} ms`;
    }
    // A fetch that cannot reach the server (not running, CORS, blocked by the
    // browser or the page CSP) surfaces as a TypeError with no further detail.
    return `Cannot reach ${baseUrl} (${err instanceof Error ? err.message : String(err)}). ` +
      'Is the local service running? Check the browser console for CORS/CSP errors.';
  }

  function prettify(body: string): string {
    try {
      return JSON.stringify(JSON.parse(body), null, 2);
    } catch {
      return body;
    }
  }

  async function pollStatus(): Promise<void> {
    if (polling) return; // never stack requests if the server is slow
    polling = true;
    try {
      const { ok, status, body } = await request('GET', '/status');
      rawStatus = prettify(body);
      lastUpdate = new Date();
      if (!ok) {
        reachability = 'error';
        statusError = `HTTP ${status}`;
        vpnState = null;
        statusDeviceId = null;
        return;
      }
      reachability = 'ok';
      statusError = '';
      try {
        const parsed = JSON.parse(body);
        vpnState = typeof parsed?.state === 'string' ? parsed.state : null;
        statusDeviceId = parsed?.[STATUS_DEVICE_ID_FIELD] != null ? String(parsed[STATUS_DEVICE_ID_FIELD]) : null;
      } catch {
        vpnState = null;
        statusDeviceId = null;
      }
    } catch (err) {
      reachability = 'error';
      statusError = describeError(err);
      vpnState = null;
      statusDeviceId = null;
      rawStatus = '';
      lastUpdate = new Date();
    } finally {
      polling = false;
    }
  }

  function loadDeviceId(): void {
    if (typeof context?.createResourceDataClient !== 'function') {
      deviceIdState = 'missing';
      return;
    }
    try {
      resourceClient = context.createResourceDataClient();
      cancelAssetQuery = resourceClient.query({ selector: 'Asset', fields: ['publicId', 'name', 'custom'] }, ([result]) => {
        const value = result?.data?.custom?.[DEVICE_ID_PROPERTY];
        if (value === undefined || value === null || String(value).trim() === '') {
          vpnDeviceId = null;
          deviceIdState = 'missing';
        } else {
          vpnDeviceId = String(value).trim();
          deviceIdState = 'ok';
        }
      });
    } catch (err) {
      console.error('[3rd-party-vpn] asset query failed', err);
      deviceIdState = 'error';
    }
  }

  async function runAction(action: 'connect' | 'disconnect'): Promise<void> {
    // The query string keeps POST /connect a CORS "simple request" (no body,
    // no custom headers), so no extra preflight is needed.
    const path =
      action === 'connect' && vpnDeviceId
        ? `/connect?${DEVICE_ID_PARAM}=${encodeURIComponent(vpnDeviceId)}`
        : `/${action}`;
    pendingAction = action;
    actionResult = '';
    actionError = false;
    try {
      const { ok, status, body } = await request('POST', path);
      actionError = !ok;
      actionResult = `POST ${path} → HTTP ${status}${ok ? '' : body ? ` ${body}` : ''}`;
    } catch (err) {
      actionError = true;
      actionResult = `POST ${path} failed: ${describeError(err)}`;
    } finally {
      pendingAction = null;
      pollStatus();
    }
  }

  onMount(() => {
    loadDeviceId();
    pollStatus();
    timer = setInterval(pollStatus, POLL_INTERVAL_MS);
  });

  onDestroy(() => {
    if (timer) clearInterval(timer);
    cancelAssetQuery?.();
    resourceClient?.destroy();
  });


  // Single toggle button: its action follows the state reported by /status.
  // The local VPN serves one device at a time. This component only reflects
  // the VPN state when it is busy with *this* asset's device; otherwise, for
  // this device, the VPN is simply disconnected.
  let otherDeviceId: string | null = $derived(
    vpnState && vpnState !== 'disconnected' && statusDeviceId !== vpnDeviceId ? (statusDeviceId ?? '(unknown)') : null,
  );

  let ownState: string | null = $derived(otherDeviceId !== null ? 'disconnected' : vpnState);

  let nextAction: 'connect' | 'disconnect' = $derived(
    ownState === 'connected' || ownState === 'connecting' ? 'disconnect' : 'connect',
  );

  let transient = $derived(ownState === 'connecting' || ownState === 'disconnecting');

  let busy = $derived(transient || pendingAction !== null);

  let buttonDisabled = $derived(
    pendingAction !== null ||
      transient ||
      reachability !== 'ok' ||
      (nextAction === 'connect' && deviceIdState !== 'ok'),
  );

  let buttonLabel = $derived(
    pendingAction === 'connect' || ownState === 'connecting'
      ? 'Connecting…'
      : pendingAction === 'disconnect' || ownState === 'disconnecting'
        ? 'Disconnecting…'
        : nextAction === 'connect'
          ? 'Connect'
          : 'Disconnect',
  );

</script>

<div class="vpn">
  <button
    class="btn"
    class:btn--connect={!busy && nextAction === 'connect'}
    class:btn--disconnect={!busy && nextAction === 'disconnect'}
    disabled={buttonDisabled}
    title={nextAction === 'connect' && deviceIdState !== 'ok' ? `No ${DEVICE_ID_PROPERTY} on this asset` : ''}
    onclick={(e) => {
      // On a device card the whole card is a link to the asset page: keep
      // the click inside the component.
      e.stopPropagation();
      runAction(nextAction);
    }}
  >
    {buttonLabel}
  </button>

  <div class="meta" class:meta--error={deviceIdState === 'missing' || deviceIdState === 'error'}>
    {#if deviceIdState === 'loading'}
      Reading {DEVICE_ID_PROPERTY}…
    {:else if deviceIdState === 'ok'}
      {DEVICE_ID_PROPERTY}: <strong>{vpnDeviceId}</strong>
    {:else if deviceIdState === 'error'}
      Could not read the asset (see browser console)
    {:else}
      No {DEVICE_ID_PROPERTY} on this asset
    {/if}
  </div>

  {#if otherDeviceId !== null}
    <div class="meta">VPN in use by another device: <strong>{otherDeviceId}</strong></div>
  {/if}

  <div class="log-header">
    <label for="vpn-status">Status</label>
    <span>{lastUpdate ? lastUpdate.toLocaleTimeString() : ''}</span>
  </div>
  <textarea
    id="vpn-status"
    class="log"
    class:log--error={reachability === 'error'}
    readonly
    onclick={(e) => e.stopPropagation()}
    value={reachability === 'error' ? `${statusError}${rawStatus ? `\n${rawStatus}` : ''}` : rawStatus}
  ></textarea>

  {#if actionResult}
    <div class="meta" class:meta--error={actionError}>{actionResult}</div>
  {/if}
</div>

<style lang="scss">
  // Colours come from the portal theme (IXON design tokens, see
  // context.getDesignToken); the fallbacks only apply outside the portal.
  .vpn {
    --vpn-fg: var(--uic-on-background, rgb(0 0 0 / 87%));
    --vpn-primary: var(--uic-primary, #ffeb3b);
    --vpn-on-primary: var(--uic-on-primary, rgb(0 0 0 / 87%));
    --vpn-error: var(--uic-error, #c62828);

    box-sizing: border-box;
    height: 100%;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 0 8px 8px;
    font-family: var(--font-family, inherit);
    color: var(--vpn-fg);
    overflow: hidden;
  }

  .btn {
    flex: none;
    height: 36px;
    width: 100%;
    border: none;
    border-radius: 4px;
    font-family: inherit;
    font-size: 16px;
    cursor: pointer;
    // Disabled / transitional look, as for IXON's own offline buttons.
    background: color-mix(in srgb, var(--vpn-fg) 10%, transparent);
    color: color-mix(in srgb, var(--vpn-fg) 38%, transparent);

    &--connect {
      background: var(--vpn-primary);
      color: var(--vpn-on-primary);
    }

    &--disconnect {
      background: color-mix(in srgb, var(--vpn-error) 35%, white);
      color: color-mix(in srgb, var(--vpn-error) 70%, black);
    }

    &:not(:disabled):hover {
      filter: brightness(0.95);
    }

    &:disabled {
      cursor: default;
    }

    &--connect:disabled,
    &--disconnect:disabled {
      background: color-mix(in srgb, var(--vpn-fg) 10%, transparent);
      color: color-mix(in srgb, var(--vpn-fg) 38%, transparent);
    }
  }

  .meta {
    font-size: 12px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;

    &--error {
      color: var(--vpn-error);
    }
  }

  .log-header {
    display: flex;
    justify-content: space-between;
    font-size: 12px;
    opacity: 0.6;
  }

  .log {
    flex: 1;
    min-height: 40px;
    resize: none;
    box-sizing: border-box;
    width: 100%;
    margin: 0;
    padding: 4px 6px;
    font-family: ui-monospace, Menlo, monospace;
    font-size: 11px;
    color: var(--vpn-fg);
    background: var(--uic-background, #fff);
    border: 1px solid var(--card-border-color, rgb(0 0 0 / 12%));
    border-radius: 4px;

    &--error {
      border-color: var(--vpn-error);
      color: var(--vpn-error);
    }
  }
</style>
