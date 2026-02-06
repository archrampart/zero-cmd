<script lang="ts">
	import { onMount } from 'svelte';
	import '$lib/styles/global.css';
	import '$lib/styles/effects.css';
	import ConnectionBar from '$lib/components/ConnectionBar.svelte';
	import Sidebar from '$lib/components/Sidebar.svelte';
	import { initAutoConnect } from '$lib/stores/connection';

	let { children } = $props();

	onMount(() => {
		initAutoConnect();
	});
</script>

<div class="app-layout scanlines">
	<ConnectionBar />
	<div class="app-body">
		<Sidebar />
		<main class="app-content">
			{@render children()}
		</main>
	</div>
</div>

<style>
	.app-layout {
		display: flex;
		flex-direction: column;
		height: 100vh;
		overflow: hidden;
		position: relative;
	}
	.app-body {
		display: flex;
		flex: 1;
		overflow: hidden;
	}
	.app-content {
		flex: 1;
		overflow-y: auto;
		padding: var(--spacing-md);
	}
</style>
