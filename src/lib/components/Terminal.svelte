<script lang="ts">
	import { tick } from 'svelte';
	import { activityLog, clearLog } from '$lib/stores/history';
	import type { LogEntry } from '$lib/types';

	let container: HTMLDivElement;
	let autoScroll = $state(true);
	let filterModule = $state('all');
	let filterType = $state('all');

	let filteredLogs = $derived(
		$activityLog.filter((log) => {
			if (filterModule !== 'all' && log.module !== filterModule) return false;
			if (filterType !== 'all' && log.type !== filterType) return false;
			return true;
		})
	);

	$effect(() => {
		// Trigger on filteredLogs change
		filteredLogs;
		if (autoScroll && container) {
			tick().then(() => {
				container.scrollTop = container.scrollHeight;
			});
		}
	});

	function typeColor(type: string): string {
		switch (type) {
			case 'command': return 'var(--color-primary)';
			case 'response': return 'var(--color-info)';
			case 'error': return 'var(--color-danger)';
			case 'warning': return 'var(--color-secondary)';
			default: return 'var(--color-text-dim)';
		}
	}

	function formatTime(date: Date): string {
		return date.toLocaleTimeString('en-US', {
			hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit'
		});
	}

	function copyEntry(log: LogEntry) {
		navigator.clipboard?.writeText(
			`[${formatTime(log.timestamp)}] [${log.module}] ${log.message}`
		);
	}
</script>

<div class="terminal card">
	<div class="terminal-header">
		<span class="text-primary text-sm">ACTIVITY LOG</span>
		<div class="terminal-filters">
			<select bind:value={filterModule}>
				<option value="all">ALL</option>
				<option value="system">SYS</option>
				<option value="storage">STOR</option>
				<option value="gui">GUI</option>
				<option value="gpio">GPIO</option>
				<option value="serial">SER</option>
				<option value="rpc">RPC</option>
			</select>
			<select bind:value={filterType}>
				<option value="all">ALL</option>
				<option value="command">CMD</option>
				<option value="response">RES</option>
				<option value="error">ERR</option>
				<option value="info">INFO</option>
			</select>
			<label class="auto-scroll-label">
				<input type="checkbox" bind:checked={autoScroll} /> Auto
			</label>
			<button class="text-xs" onclick={clearLog}>CLR</button>
		</div>
	</div>
	<div class="terminal-output" bind:this={container}>
		{#each filteredLogs as log (log.id)}
			<button class="log-entry" onclick={() => copyEntry(log)} title="Click to copy">
				<span class="log-time text-dim">{formatTime(log.timestamp)}</span>
				<span class="log-module" style="color: var(--color-secondary)">[{log.module}]</span>
				<span class="log-type" style="color: {typeColor(log.type)}">{log.type.toUpperCase()}</span>
				<span class="log-msg">{log.message}</span>
			</button>
		{/each}
		{#if filteredLogs.length === 0}
			<div class="empty-state text-dim text-xs">Waiting for activity...</div>
		{/if}
	</div>
</div>

<style>
	.terminal { display: flex; flex-direction: column; height: 280px; }
	.terminal-header {
		display: flex; justify-content: space-between; align-items: center;
		padding-bottom: var(--spacing-sm);
		border-bottom: 1px solid var(--color-border);
		margin-bottom: var(--spacing-xs);
		flex-wrap: wrap; gap: var(--spacing-sm);
	}
	.terminal-filters { display: flex; gap: var(--spacing-xs); align-items: center; }
	.terminal-filters select { font-size: 9px; padding: 2px 4px; }
	.auto-scroll-label {
		font-size: 9px; color: var(--color-text-dim);
		display: flex; align-items: center; gap: 3px; cursor: pointer;
	}
	.terminal-output {
		flex: 1; overflow-y: auto; font-size: var(--font-size-xs); line-height: 1.8;
	}
	.log-entry {
		display: flex; gap: 8px; cursor: pointer; padding: 2px 4px;
		width: 100%; border: none; background: none; text-align: left;
		font-family: var(--font-mono); font-size: var(--font-size-xs);
		line-height: 1.6; border-radius: 2px;
	}
	.log-entry:hover { background: rgba(255, 255, 255, 0.04); }
	.log-time { flex-shrink: 0; min-width: 58px; white-space: nowrap; }
	.log-module { flex-shrink: 0; min-width: 60px; font-size: 9px; text-transform: uppercase; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.log-type { flex-shrink: 0; min-width: 48px; font-size: 9px; font-weight: 600; white-space: nowrap; }
	.log-msg { flex: 1; word-break: break-word; color: var(--color-text); white-space: pre-wrap; overflow-wrap: break-word; }
	.empty-state { padding: var(--spacing-lg); text-align: center; }
</style>
