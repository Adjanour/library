<script lang="ts">
    import type { Snippet } from "svelte";

    let { panel, panelId, panelTitle, onDismiss, children }: {
        panel?: Snippet;
        panelId: string;
        panelTitle: string;
        onDismiss: () => void;
        children: Snippet;
    } = $props();
</script>

<div class="workspace relative flex min-h-0 flex-1 bg-surface-0">
    {#if panel}
        <button type="button" class="scrim absolute inset-0 z-20 bg-black/35" tabindex="-1"
            aria-label="Dismiss reader panel" onclick={onDismiss}></button>
        <aside id={panelId} aria-label={panelTitle}
            class="panel absolute inset-y-0 start-0 z-30 flex w-80 max-w-[85%] flex-col border-e border-border bg-surface-1 shadow-sm">
            {@render panel()}
        </aside>
    {/if}
    <div class="relative min-h-0 min-w-0 flex-1">
        {@render children()}
    </div>
</div>

<style>
    @media (prefers-reduced-motion: no-preference) {
        .panel { animation: panel-in 220ms cubic-bezier(0.23, 1, 0.32, 1) both; }
        .scrim { animation: scrim-in 180ms ease-out both; }
    }
    @keyframes panel-in {
        from { opacity: 0; transform: translateX(-10px); }
    }
    @keyframes scrim-in {
        from { opacity: 0; }
    }
    .workspace {
        container-type: inline-size;
    }

    @container (min-width: 48rem) {
        .panel {
            position: static;
            width: clamp(14rem, 29cqw, 20rem);
            flex-shrink: 0;
            box-shadow: none;
        }

        .scrim {
            display: none;
        }
    }
</style>
