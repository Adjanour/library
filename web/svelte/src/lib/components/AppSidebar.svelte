<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { page } from '$app/state';
  import { fly } from 'svelte/transition';
  import { firstAppPaint, reducedMotion } from '$lib/motion';

  type Link = { href: string; label: string; icon: string; hint?: string; group: 'main' | 'meta' };

  const items: Link[] = [
    { href: '/', label: 'Dashboard', icon: 'dashboard', group: 'main' },
    { href: '/continue', label: 'Continue Reading', icon: 'continue', group: 'main' },
    { href: '/queue', label: 'Queue', icon: 'queue', group: 'main' },
    { href: '/recent', label: 'Recent', icon: 'recent', group: 'main' },
    { href: '/collections', label: 'Collections', icon: 'collections', group: 'main' },
    { href: '/library', label: 'All Library', icon: 'library', group: 'main' },
    { href: '/settings', label: 'Settings', icon: 'settings', hint: ',', group: 'meta' },
  ];

  // Shortcut hints follow the platform, like the shell keyboard handler:
  // Cmd on macOS, Ctrl elsewhere. Hardcoding ⌘ misleads Linux/Windows users.
  let mod = $state('Ctrl');
  const modText = $derived(mod === 'Ctrl' ? 'Ctrl+' : mod);
  onMount(async () => {
    mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
    await tick();
    measure();
    // Webfont swap can shift row offsets after the first measure.
    void document.fonts?.ready.then(() => measure());
  });

  let refs: Array<HTMLAnchorElement | undefined> = [];
  let highlight = $state({ top: 0, height: 0, visible: false });

  const activeIndex = $derived(items.findIndex((item) => item.href === page.url.pathname));

  // Entrance cascade plays once per session, on the first app paint.
  const playIntro = firstAppPaint() && !reducedMotion();
  function intro(index: number) {
    return playIntro ? { x: -8, duration: 200, delay: 100 + index * 25 } : {};
  }

  const highlightStrength = 'cubic-bezier(0.32, 0.72, 0, 1)';

  function measure() {
    const element = refs[activeIndex];
    // The capture must not read-then-write the same $state in one effect run
    // except through a no-op second pass, or the update depth explodes on
    // routes with no active item (e.g. the boot redirect at "/").
    if (element) {
      const top = element.offsetTop;
      const height = element.offsetHeight;
      if (highlight.top !== top || highlight.height !== height || !highlight.visible) {
        highlight = { top, height, visible: true };
      }
    } else if (highlight.visible) {
      highlight = { top: highlight.top, height: highlight.height, visible: false };
    }
  }

  // Re-measure whenever the active link changes, after every link exists.
  $effect(() => {
    for (const _ of refs) void _;
    void activeIndex;
    measure();
  });

  // A Svelte action receives (node, param). The previous curried factory
  // treated the node as the index, so refs stayed empty and the highlight
  // never measured on any route.
  function ref(node: HTMLAnchorElement, index: number) {
    refs[index] = node;
    return {
      destroy() {
        if (refs[index] === node) refs[index] = undefined;
      }
    };
  }
</script>

{#snippet navIcon(name: string)}
  <!-- One stroke weight for every icon: 1.5px at 16px. -->
  <svg class="shrink-0 text-text-muted" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
    {#if name === 'dashboard'}
      <path d="M2.5 2.5h4.75v4.75H2.5zM8.75 2.5h4.75v4.75H8.75zM2.5 8.75h4.75v4.75H2.5zM8.75 8.75h4.75v4.75H8.75z" />
    {:else if name === 'continue'}
      <path d="M8 13.5C6.6 12.4 4.7 11.9 2.5 12.1V3.6c2.2-.2 4.1.3 5.5 1.4 1.4-1.1 3.3-1.6 5.5-1.4v8.5c-2.2-.2-4.1.3-5.5 1.4z" /><path d="M8 5v8.5" />
    {:else if name === 'queue'}
      <path d="M6 4h7.5M6 8h7.5M6 12h7.5" /><path d="M2.5 4h.01M2.5 8h.01M2.5 12h.01" />
    {:else if name === 'recent'}
      <circle cx="8" cy="8" r="5.8" /><path d="M8 5.2V8l2 2" />
    {:else if name === 'collections'}
      <path d="M2 4.8A1.8 1.8 0 0 1 3.8 3h2.9l1.6 2h4.9c1 0 1.8.8 1.8 1.8v5.4A1.8 1.8 0 0 1 13.2 14H3.8A1.8 1.8 0 0 1 2 12.2z" />
    {:else if name === 'library'}
      <path d="M3.5 2.8h6.8v10.4H3.5z" /><path d="M6.9 2.8v10.4M3.5 13.2h9" />
    {:else if name === 'review'}
      <circle cx="8" cy="8" r="5.8" /><path d="m5.4 8.3 1.9 1.9 3.3-3.7" />
    {:else if name === 'organize'}
      <path d="M2 8.5h3l1.5 2h3L11 8.5h3V12a1.8 1.8 0 0 1-1.8 1.8H3.8A1.8 1.8 0 0 1 2 12z" /><path d="M8 2.5v5.8M5.9 6.2 8 8.3l2.1-2.1" />
    {:else if name === 'settings'}
      <path d="M2.8 5h10.4M2.8 11h10.4" /><path d="M5.5 3v4M10.5 9v4" />
    {:else if name === 'diagnostics'}
      <path d="M2 8h2.8l1.8-3.8 3 7.6L11.4 8H14" />
    {:else}
      <path d="M2 4.5h12v7H2z" /><path d="M4.3 8h.01M8 8h.01M11.7 8h.01M5 11h6" />
    {/if}
  </svg>
{/snippet}

<aside class="flex h-full flex-col border-border bg-surface-1 p-4">
  <a class="mb-6 flex items-center gap-2.5" href="/continue">
    <span class="grid size-7 shrink-0 place-items-center rounded-md border border-border bg-surface-0" aria-hidden="true">
      <svg viewBox="0 0 64 64" width="15" height="15" class="text-text-primary" aria-hidden="true"><rect x="13" y="22" width="9" height="28" rx="1.5" fill="currentColor" /><path class="fill-link" d="M27 50V14h10v36h-3.2L32 44.5 28.2 50z" /><rect x="42" y="26" width="9" height="24" rx="1.5" fill="currentColor" /><rect x="6" y="50" width="52" height="4" rx="2" fill="currentColor" /></svg>
    </span>
    <span class="ui-title text-sm text-text-primary">Library</span>
  </a>
  <nav class="relative" aria-label="Primary navigation">
    <div
      class="sidebar-highlight rounded"
      class:on={highlight.visible}
      style:top={`${highlight.top}px`}
      style:height={`${highlight.height}px`}
      style:transition-timing-function={highlightStrength}
    ></div>
    {#each items as item, index (item.href)}
      {#if index === 0}<div class="ui-label mb-2 px-3 text-text-muted">Workspace</div>{/if}
      {#if item.group === 'meta' && items[index - 1]?.group === 'main'}<div class="mx-3 my-3 h-px bg-border"></div><div class="ui-label mb-2 px-3 text-text-muted">System</div>{/if}
      <a
        use:ref={index}
        class="flex items-center gap-2.5 px-3 py-[7px] text-sm text-text-secondary transition-colors hover:text-text-primary"
        class:selected={activeIndex === index}
        aria-current={activeIndex === index ? 'page' : undefined}
        in:fly={intro(index)}
        href={item.href}
      >{@render navIcon(item.icon)}<span class="min-w-0 flex-1 truncate">{item.label}</span>{#if item.hint}<kbd>{modText}{item.hint}</kbd>{/if}</a>
    {/each}
  </nav>
  <div class="mt-auto border-t border-border pt-3 text-xs text-text-muted">
    <p class="mt-1.5 flex items-center gap-2"><kbd>{modText}K</kbd> Search and commands</p>
    <p class="mt-1 flex items-center gap-2"><kbd>{modText}\</kbd> Toggle sidebar</p>
  </div>
</aside>

<style>
  .sidebar-highlight {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    background: var(--surface-3);
    opacity: 0;
    transition:
      top 220ms cubic-bezier(0.32, 0.72, 0, 1),
      height 220ms cubic-bezier(0.32, 0.72, 0, 1),
      opacity 160ms ease-out;
    pointer-events: none;
  }
  .sidebar-highlight.on { opacity: 1; }
  a.selected { color: var(--text-primary); z-index: 1; position: relative; }
  a.selected :global(svg) { color: var(--text-primary); }
  kbd {
    font-family: var(--font-mono);
    font-feature-settings: "calt" 0;
    font-size: 0.75rem;
    padding: 1px 4px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text-secondary);
  }
</style>
