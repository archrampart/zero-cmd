<script lang="ts">
	import { isConnected } from '$lib/stores/connection';
	import Nrf24Manager from '$lib/components/Nrf24Manager.svelte';
</script>

<div class="fade-in">
	<h1 class="text-primary text-lg" style="letter-spacing: 2px; margin-bottom: var(--spacing-md);">
		NRF24
	</h1>

	{#if !$isConnected}
		<div class="card" style="padding: var(--spacing-xl); text-align: center;">
			<p class="text-secondary" style="font-size: var(--font-size-lg); letter-spacing: 2px;">CONNECT FLIPPER</p>
			<p class="text-dim text-xs mt-md">Connect your Flipper Zero to use NRF24 modules</p>
		</div>
	{:else}
		<Nrf24Manager />
	{/if}
</div>
