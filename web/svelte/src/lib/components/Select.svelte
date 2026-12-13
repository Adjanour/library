<script lang="ts">
  import { tick } from 'svelte';

  let {
    id,
    label,
    value,
    options,
    onchange,
    compact = false,
    class: className = '',
  }: {
    id?: string;
    label: string;
    value: string;
    options: { value: string; label: string }[];
    onchange: (value: string) => void;
    compact?: boolean;
    class?: string;
  } = $props();

  let open = $state(false);
  let rootEl = $state<HTMLDivElement>();
  let buttonEl = $state<HTMLButtonElement>();
  let menuEl = $state<HTMLDivElement>();
  let optionEls = $state<HTMLButtonElement[]>([]);

  // Move the menu node to <body> while open: fixed descendants are still
  // clipped by overflow/filter ancestors (scroll panels, blurred
  // popovers), so the only reliable escape is out of the subtree.
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return {
      destroy() {
        node.remove();
      },
    };
  }

  const selected = $derived(options.find((option) => option.value === value) ?? options[0]);

  let menuStyle = $state('');

  // The menu is fixed-positioned (flipping above the button when space
  // runs out) so scroll containers and overflow-hidden cards in the
  // surrounding UI can never clip it.
  function updateMenuPosition() {
    const rect = buttonEl?.getBoundingClientRect();
    if (!rect) return;
    // Fixed elements position against the nearest transformed/filtered
    // ancestor (e.g. a backdrop-blur popover), not the viewport — offset
    // by that containing block when present.
    let cbLeft = 0, cbTop = 0, cbHeight = window.innerHeight;
    let ancestor = (menuEl ?? buttonEl)?.parentElement ?? null;
    while (ancestor) {
      const cs = getComputedStyle(ancestor);
      if (cs.transform !== 'none' || cs.filter !== 'none' || cs.backdropFilter !== 'none' || cs.willChange.includes('transform') || cs.willChange.includes('filter')) {
        const r = ancestor.getBoundingClientRect();
        cbLeft = r.left; cbTop = r.top; cbHeight = r.height;
        break;
      }
      ancestor = ancestor.parentElement;
    }
    const estimatedHeight = Math.min(256, options.length * (compact ? 32 : 38) + 12);
    const gap = 6;
    if (rect.bottom + gap + estimatedHeight > window.innerHeight - 8 && rect.top - gap - estimatedHeight >= 8) {
      menuStyle = `position:fixed;left:${rect.left - cbLeft}px;width:${rect.width}px;bottom:${cbTop + cbHeight - rect.top + gap}px;transform-origin:center bottom;`;
    } else {
      menuStyle = `position:fixed;left:${rect.left - cbLeft}px;width:${rect.width}px;top:${rect.bottom + gap - cbTop}px;transform-origin:center top;`;
    }
  }

  $effect(() => {
    if (!open) return;
    updateMenuPosition();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (rootEl?.contains(target) || menuEl?.contains(target)) return;
      open = false;
    };
    const onScrollOrResize = () => updateMenuPosition();
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  });

  async function openMenu() {
    updateMenuPosition();
    open = true;
    await tick();
    updateMenuPosition();
    const index = Math.max(0, options.findIndex((option) => option.value === value));
    optionEls[index]?.focus({ preventScroll: true });
  }

  function closeMenu(refocus = true) {
    open = false;
    if (refocus) buttonEl?.focus({ preventScroll: true });
  }

  function choose(optionValue: string) {
    onchange(optionValue);
    closeMenu();
  }

  function onButtonKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      void openMenu();
    }
  }

  function onMenuKeydown(event: KeyboardEvent) {
    const index = optionEls.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu();
      return;
    }
    if (index < 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      optionEls[Math.min(optionEls.length - 1, index + 1)]?.focus({ preventScroll: true });
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      optionEls[Math.max(0, index - 1)]?.focus({ preventScroll: true });
    } else if (event.key === 'Home') {
      event.preventDefault();
      optionEls[0]?.focus({ preventScroll: true });
    } else if (event.key === 'End') {
      event.preventDefault();
      optionEls[optionEls.length - 1]?.focus({ preventScroll: true });
    }
  }
</script>

<div class="relative {className}" bind:this={rootEl}>
  <button
    bind:this={buttonEl}
    {id}
    type="button"
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-label={label}
    class="flex w-full items-center justify-between gap-2 border border-border bg-surface-2 text-text-primary shadow-[var(--field-shadow)] transition-colors hover:bg-surface-3 {compact ? 'rounded px-2 py-1 text-xs' : 'rounded-lg px-3 py-2 text-sm'}"
    onclick={() => (open ? closeMenu(false) : void openMenu())}
    onkeydown={onButtonKeydown}
  >
    <span class="truncate">{selected?.label}</span>
    <svg class="size-4 shrink-0 text-text-muted transition-transform duration-150 {open ? 'rotate-180' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
  </button>
  {#if open}
    <div
      bind:this={menuEl}
      use:portal
      role="listbox"
      tabindex="-1"
      aria-label={label}
      style={menuStyle}
      class="ui-popover z-50 max-h-64 overflow-y-auto rounded-xl border border-border bg-surface-1 p-1 shadow-raised"
      onkeydown={onMenuKeydown}
      onfocusout={(event) => {
        const next = event.relatedTarget as Node | null;
        if (!next || (!rootEl?.contains(next) && !menuEl?.contains(next))) open = false;
      }}
    >
      {#each options as option, index (option.value)}
        <button
          bind:this={optionEls[index]}
          type="button"
          role="option"
          aria-selected={option.value === value}
          class="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left transition-colors hover:bg-surface-3 focus-visible:bg-surface-3 {compact ? 'py-1.5 text-xs' : 'py-2 text-sm'} {option.value === value ? 'text-text-primary' : 'text-text-secondary'}"
          onclick={() => choose(option.value)}
        >
          <span class="truncate">{option.label}</span>
          {#if option.value === value}
            <svg class="size-4 shrink-0 text-text-secondary" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5" /></svg>
          {/if}
        </button>
      {/each}
    </div>
  {/if}
</div>
