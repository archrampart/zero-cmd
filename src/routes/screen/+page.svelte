<script lang="ts">
	import { isConnected } from '$lib/stores/connection';
	import ScreenMirror from '$lib/components/ScreenMirror.svelte';
</script>

<div class="fade-in">
	<h1 class="text-primary text-lg" style="letter-spacing: 2px; margin-bottom: var(--spacing-md);">
		SCREEN MIRROR
	</h1>

	{#if $isConnected}
		<ScreenMirror scale={4} />
	{:else}
		<div class="card text-center" style="padding: var(--spacing-xl);">
			<p class="text-dim">Connect your Flipper Zero to mirror its screen.</p>
		</div>
	{/if}
</div>
