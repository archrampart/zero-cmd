<script lang="ts">
	import { isConnected } from '$lib/stores/connection';
	import FileExplorer from '$lib/components/FileExplorer.svelte';
</script>

<div class="files-page fade-in">
	<h1 class="text-primary text-lg" style="letter-spacing: 2px; margin-bottom: var(--spacing-md);">
		FILE MANAGER
	</h1>

	{#if $isConnected}
		<FileExplorer />
	{:else}
		<div class="card text-center" style="padding: var(--spacing-xl);">
			<p class="text-dim">Connect your Flipper Zero to browse files.</p>
		</div>
	{/if}
</div>

<style>
	.files-page { height: calc(100vh - var(--header-height) - var(--spacing-md) * 2); display: flex; flex-direction: column; }
</style>
