<script lang="ts">
	import { isConnected } from '$lib/stores/connection';

	interface Props {
		title: string;
		description: string;
		icon: string;
		route: string;
		phase?: number;
		requiresConnection?: boolean;
	}

	let { title, description, icon, route, phase = 1, requiresConnection = true }: Props = $props();

	let disabled = $derived(requiresConnection && !$isConnected);
</script>

{#if disabled}
	<div class="module-card card disabled">
		<div class="card-icon text-dim">{icon}</div>
		<h3 class="card-title text-dim">{title}</h3>
		<p class="card-desc text-dim text-xs">{description}</p>
		<span class="card-status text-dim text-xs">
			{phase > 1 ? `PHASE ${phase}` : 'CONNECT DEVICE'}
		</span>
	</div>
{:else}
	<a href={route} class="module-card card">
		<div class="card-icon">{icon}</div>
		<h3 class="card-title">{title}</h3>
		<p class="card-desc text-xs text-dim">{description}</p>
		<span class="card-status text-primary text-xs">READY</span>
	</a>
{/if}

<style>
	.module-card {
		display: flex;
		flex-direction: column;
		gap: var(--spacing-sm);
		text-decoration: none;
		color: inherit;
		min-height: 140px;
		transition: all 0.2s;
	}
	.module-card:not(.disabled):hover {
		border-color: var(--color-primary-dim);
		box-shadow: 0 0 20px rgba(0, 255, 65, 0.08);
		transform: translateY(-2px);
		text-decoration: none;
	}
	.module-card.disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.card-icon {
		font-size: 20px;
		font-weight: 700;
		letter-spacing: 2px;
		color: var(--color-secondary);
	}
	.module-card.disabled .card-icon { color: var(--color-text-dim); }
	.card-title {
		font-size: var(--font-size-base);
		font-weight: 700;
		color: var(--color-primary);
		letter-spacing: 1px;
	}
	.module-card.disabled .card-title { color: var(--color-text-dim); }
	.card-desc { line-height: 1.5; }
	.card-status {
		margin-top: auto;
		letter-spacing: 1px;
	}
</style>
