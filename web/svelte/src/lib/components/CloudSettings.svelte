<script lang="ts">
  import { createQuery } from '@tanstack/svelte-query';
  import { api } from '$lib/api';
  import { describeApiError } from '$lib/apiError';
  import { formatSize } from '$lib/utils';
  import { toast } from '$lib/toast.svelte';

  const statusQuery = createQuery({
    queryKey: ['settings', 'cloud'],
    queryFn: ({ signal }) => api.cloudStatus(signal),
  });
  const status = $derived($statusQuery.data ?? null);

  let accountId = $state('');
  let bucket = $state('library-blobs');
  let accessKeyId = $state('');
  let secretAccessKey = $state('');
  let endpoint = $state('');
  let connecting = $state(false);
  let syncing = $state(false);
  let confirmDisconnect = $state(false);
  let error = $state('');
  let lastSync = $state<string | null>(null);

  async function connect() {
    error = '';
    connecting = true;
    try {
      await api.connectCloud({
        accountId: accountId.trim() || undefined,
        endpoint: endpoint.trim() || undefined,
        bucket: bucket.trim(),
        accessKeyId: accessKeyId.trim(),
        secretAccessKey: secretAccessKey.trim(),
      });
      secretAccessKey = '';
      confirmDisconnect = false;
      toast('Cloud storage connected');
      await $statusQuery.refetch();
    } catch (cause) {
      error = describeApiError(cause, 'Could not connect — check the details and try again.').message;
    } finally {
      connecting = false;
    }
  }

  async function disconnect() {
    error = '';
    try {
      await api.disconnectCloud();
      confirmDisconnect = false;
      accessKeyId = '';
      toast('Cloud storage disconnected');
      await $statusQuery.refetch();
    } catch (cause) {
      error = describeApiError(cause, 'Could not disconnect.').message;
    }
  }

  async function syncNow() {
    error = '';
    lastSync = null;
    syncing = true;
    try {
      const summary = await api.syncCloud();
      lastSync = summary.error
        ? `Stopped after uploading ${summary.uploaded} blob(s): ${summary.error}`
        : `Uploaded ${summary.uploaded} blob(s) (${formatSize(summary.bytesUploaded)}) · ${summary.alreadyPresent} already in cloud`;
      if (!summary.error) toast('Cloud sync complete');
    } catch (cause) {
      error = describeApiError(cause, 'Sync failed.').message;
    } finally {
      syncing = false;
    }
  }
</script>

<div class="space-y-6 pb-10">
  <header>
    <h2 class="text-base font-medium">Cloud storage</h2>
    <p class="mt-1 max-w-xl text-sm leading-5 text-text-secondary">
      Your catalog and originals stay on this device. Connecting Cloudflare R2 only adds a synced copy of your
      managed books, so they follow you to other devices — everything keeps working offline, and disconnecting
      never deletes your local files.
    </p>
  </header>

  {#if $statusQuery.isPending}
    <div class="rounded-xl border border-border bg-surface-1 p-6" aria-busy="true" inert aria-hidden="true">
      <div class="h-5 w-52 animate-pulse rounded bg-surface-2"></div>
      <div class="mt-4 h-9 w-full animate-pulse rounded bg-surface-2"></div>
    </div>
  {:else if status?.configured}
    <section class="rounded-xl border border-border bg-surface-1 p-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p class="text-sm font-medium">Connected — {status.bucket}</p>
          <p class="mt-1 text-xs text-text-secondary">
            {status.endpointHost} · access key ••••{status.accessKeyHint}
            {#if status.source === 'env'}· configured via environment variables{/if}
          </p>
        </div>
        <span class="ui-stamp">Synced copy</span>
      </div>
      {#if lastSync}<p class="mt-3 text-xs text-text-secondary" role="status">{lastSync}</p>{/if}
      {#if error}<p class="mt-3 text-xs text-error" role="alert">{error}</p>{/if}
      <div class="mt-4 flex flex-wrap gap-2">
        <button class="ui-button-primary px-3 py-1.5 text-sm disabled:opacity-40" disabled={syncing} onclick={syncNow}>
          {syncing ? 'Syncing… (large libraries can take a while)' : 'Sync managed books now'}
        </button>
        {#if status.source !== 'env'}
          {#if confirmDisconnect}
            <button class="rounded-lg px-3 py-1.5 text-sm text-error hover:bg-error/10" onclick={disconnect}>Confirm disconnect</button>
            <button class="rounded-lg px-3 py-1.5 text-sm text-text-secondary hover:bg-surface-2" onclick={() => (confirmDisconnect = false)}>Keep connection</button>
          {:else}
            <button class="ui-button px-3 py-1.5 text-sm" onclick={() => (confirmDisconnect = true)}>Disconnect</button>
          {/if}
        {/if}
      </div>
      <p class="mt-3 text-xs text-text-muted">Sync uploads only managed copies that are missing from the bucket (by content hash) — re-running is safe and picks up where it stopped.</p>
    </section>
  {:else}
    <section class="rounded-xl border border-border bg-surface-1 p-5">
      <h3 class="text-sm font-medium">Connect Cloudflare R2</h3>
      <ol class="mt-3 list-decimal space-y-2 pl-5 text-sm leading-5 text-text-secondary">
        <li>
          Create a bucket in the
          <a class="text-link underline underline-offset-2" href="https://dash.cloudflare.com/?to=/:account/r2/overview" target="_blank" rel="noopener noreferrer">Cloudflare R2 dashboard</a>
          (name it <span class="font-mono text-xs">library-blobs</span> or your own).
        </li>
        <li>
          In R2, create an API token with <span class="text-text-primary">Object Read &amp; Write</span> scoped to that bucket
          (<a class="text-link underline underline-offset-2" href="https://dash.cloudflare.com/?to=/:account/r2/api-tokens" target="_blank" rel="noopener noreferrer">Manage API tokens</a>).
        </li>
        <li>Copy your <span class="text-text-primary">Account ID</span> (shown in the R2 overview) and the token's Access Key ID + Secret, then paste them below.</li>
      </ol>
      <p class="mt-3 text-xs text-text-muted">Your secret is stored in a separate 0600 file on this device, never in the catalog database, and is never sent anywhere except Cloudflare over TLS.</p>

      <form
        class="mt-5 grid max-w-xl gap-3"
        onsubmit={(event) => {
          event.preventDefault();
          void connect();
        }}
      >
        <div>
          <label for="cloud-account" class="text-xs text-text-muted">Account ID</label>
          <input id="cloud-account" class="ui-field mt-1 text-sm" bind:value={accountId} autocomplete="off" spellcheck="false" placeholder="e.g. 9f2c…a41b" />
        </div>
        <div>
          <label for="cloud-bucket" class="text-xs text-text-muted">Bucket</label>
          <input id="cloud-bucket" class="ui-field mt-1 font-mono text-sm" bind:value={bucket} autocomplete="off" spellcheck="false" />
        </div>
        <div>
          <label for="cloud-access-key" class="text-xs text-text-muted">Access Key ID</label>
          <input id="cloud-access-key" class="ui-field mt-1 font-mono text-sm" bind:value={accessKeyId} autocomplete="off" spellcheck="false" />
        </div>
        <div>
          <label for="cloud-secret" class="text-xs text-text-muted">Secret Access Key</label>
          <input id="cloud-secret" type="password" class="ui-field mt-1 font-mono text-sm" bind:value={secretAccessKey} autocomplete="new-password" spellcheck="false" />
        </div>
        <details>
          <summary class="cursor-pointer select-none text-xs text-text-secondary hover:text-text-primary">Advanced: custom endpoint</summary>
          <div class="mt-2">
            <label for="cloud-endpoint" class="text-xs text-text-muted">Endpoint URL (optional — overrides Account ID, e.g. for MinIO)</label>
            <input id="cloud-endpoint" class="ui-field mt-1 font-mono text-sm" bind:value={endpoint} autocomplete="off" spellcheck="false" placeholder="https://<account-id>.r2.cloudflarestorage.com" />
          </div>
        </details>
        {#if error}<p class="text-xs text-error" role="alert">{error}</p>{/if}
        <div>
          <button class="ui-button-primary px-4 py-2 text-sm disabled:opacity-40" disabled={connecting} type="submit">
            {connecting ? 'Testing connection…' : 'Test & connect'}
          </button>
        </div>
      </form>
    </section>
  {/if}
</div>
