<script lang="ts">
	import { onMount } from 'svelte';
	import { cn } from '$lib/utils.js';

	let {
		open = $bindable(false),
		title = '',
		children,
		class: className = ''
	} = $props();

	let dialog: HTMLDialogElement;

	$effect(() => {
		if (open && dialog && !dialog.open) {
			dialog.showModal();
		} else if (!open && dialog?.open) {
			dialog.close();
		}
	});

	function handleClose() {
		open = false;
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			handleClose();
		}
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
	bind:this={dialog}
	onclose={handleClose}
	onclick={(e) => e.target === dialog && handleClose()}
	onkeydown={handleKeydown}
	class={cn(
		"fixed inset-0 m-auto max-h-[90vh] w-[90vw] max-w-2xl flex-col rounded-xl border bg-background p-0 shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-sm",
		"open:flex hidden",
		className
	)}
>
	{#if title}
		<div class="flex items-center justify-between border-b px-6 py-4">
			<h3 class="text-lg font-semibold leading-none tracking-tight">{title}</h3>
			<button
				type="button"
				onclick={handleClose}
				class="rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
			>
				<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-4"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
				<span class="sr-only">Close</span>
			</button>
		</div>
	{/if}
	<div class="flex-1 overflow-y-auto p-6">
		{@render children?.()}
	</div>
</dialog>

<style>
	/* Гарантируем, что диалог скрыт, когда не открыт, перебивая фиксированное позиционирование */
	dialog:not([open]) {
		display: none !important;
	}

	dialog::backdrop {
		animation: fade-in 0.2s ease-out;
	}

	@keyframes fade-in {
		from { opacity: 0; }
		to { opacity: 1; }
	}

	dialog[open] {
		animation: zoom-in 0.2s ease-out;
	}

	@keyframes zoom-in {
		from { transform: scale(0.95); opacity: 0; }
		to { transform: scale(1); opacity: 1; }
	}
</style>
