<script lang="ts">
	import { isConnected } from '$lib/stores/connection';
	import Esp8266Manager from '$lib/components/Esp8266Manager.svelte';
</script>

<div class="fade-in">
	<h1 class="text-primary text-lg" style="letter-spacing: 2px; margin-bottom: var(--spacing-md);">
		ESP8266 / DEAUTHER
	</h1>

	{#if !$isConnected}
		<div class="card" style="padding: var(--spacing-xl); text-align: center;">
			<p class="text-secondary" style="font-size: var(--font-size-lg); letter-spacing: 2px;">CONNECT FLIPPER</p>
			<p class="text-dim text-xs mt-md">Connect your Flipper Zero to use ESP8266 Deauther</p>
		</div>
	{:else}
		<Esp8266Manager />
	{/if}
</div>
