<script lang="ts">
	import { onMount } from 'svelte';
	import { flipper, isConnected, connectionState } from '$lib/stores/connection';
	import { addLog } from '$lib/stores/history';
	import { formatBytes } from '$lib/utils/bytes';
	import { parseIrFile, formatIrFrequency } from '$lib/utils/infrared';
	import type { IrSignal, IrParsed, IrSignalEntry, FileEntry } from '$lib/types';

	const IR_PATH = '/ext/infrared';

	let remotes = $state<IrSignal[]>([]);
	let loading = $state(false);
	let error = $state<string | null>(null);
	let selectedRemote = $state<IrSignal | null>(null);
	let sending = $state(false);
	let fileInput: HTMLInputElement;

	let prevConnected = $state(false);
	$effect(() => {
		if ($isConnected && !prevConnected && $flipper) {
			loadRemotes();
		}
		prevConnected = $isConnected;
	});

	// Cleanup on component destroy
	onMount(() => {
		return () => {
			if (sending) {
				const commands = $connectionState.commands;
				if (commands) {
					commands.sendButtonPress('BACK').catch(() => {});
					setTimeout(() => { commands.exitApp().catch(() => {}); }, 300);
				}
				sending = false;
			}
		};
	});

	/** Start app with SYSTEM_LOCKED retry */
	async function tryStartApp(commands: any, appName: string, args: string): Promise<void> {
		try {
			await commands.startApp(appName, args);
		} catch (err: any) {
			if (err?.message?.includes('SYSTEM_LOCKED') || err?.message?.includes('APP_SYSTEM_LOCKED')) {
				addLog('info', 'ir', 'System locked — closing existing app...');
				try { await commands.sendButtonPress('BACK'); } catch { /* ignore */ }
				await new Promise(r => setTimeout(r, 300));
				try { await commands.sendButtonPress('BACK'); } catch { /* ignore */ }
				await new Promise(r => setTimeout(r, 300));
				try { await commands.exitApp(); } catch { /* ignore */ }
				await new Promise(r => setTimeout(r, 500));
				await commands.startApp(appName, args);
			} else {
				throw err;
			}
		}
	}

	async function scanDirectory(dir: string, results: IrSignal[]): Promise<void> {
		if (!$flipper) return;
		const entries = await $flipper.listDirectory(dir);
		for (const entry of entries) {
			const fullPath = `${dir}/${entry.name}`;
			if (entry.type === 'DIR') {
				if (!entry.name.startsWith('.')) await scanDirectory(fullPath, results);
			} else if (entry.name.endsWith('.ir')) {
				let parsed: IrParsed | null = null;
				try {
					const data = await $flipper!.readFile(fullPath);
					parsed = parseIrFile(new TextDecoder().decode(data));
				} catch { /* show file anyway */ }
				const relativePath = fullPath.replace(IR_PATH + '/', '');
				results.push({ fileName: relativePath, filePath: fullPath, size: entry.size, parsed });
			}
		}
	}

	async function loadRemotes(): Promise<void> {
		if (!$flipper) return;
		loading = true;
		error = null;
		addLog('command', 'ir', `SCAN ${IR_PATH}`);

		try {
			try { await $flipper.stat(IR_PATH); } catch { await $flipper.mkdir(IR_PATH); }

			const loaded: IrSignal[] = [];
			await scanDirectory(IR_PATH, loaded);

			remotes = loaded;
			addLog('response', 'ir', `${loaded.length} remote files found`);
		} catch (err) {
			error = (err as Error).message;
			addLog('error', 'ir', `Load failed: ${error}`);
		} finally {
			loading = false;
		}
	}

	async function sendSignal(remote: IrSignal, signalEntry: IrSignalEntry): Promise<void> {
		if (!$flipper || sending) return;
		sending = true;
		addLog('command', 'ir', `SEND ${remote.fileName} → ${signalEntry.name}`);

		try {
			// Start the Infrared app with the remote file
			await tryStartApp($flipper, 'Infrared', remote.filePath);
			addLog('info', 'ir', `Opened: ${remote.fileName}`);
			await new Promise((r) => setTimeout(r, 1500));

			// Find the signal index in the parsed file
			const signalIndex = remote.parsed?.signals.findIndex(s => s.name === signalEntry.name) ?? 0;

			// Navigate DOWN to the signal index, then press OK to send
			for (let i = 0; i < signalIndex; i++) {
				await $flipper!.sendButtonPress('DOWN');
				await new Promise((r) => setTimeout(r, 150));
			}
			await new Promise((r) => setTimeout(r, 100));
			await $flipper!.sendButtonPress('OK');
			addLog('info', 'ir', `Signal "${signalEntry.name}" sent`);
		} catch (err) {
			addLog('error', 'ir', `Send failed: ${(err as Error).message}`);
		} finally {
			sending = false;
		}
	}

	async function stopSend(): Promise<void> {
		if (!$flipper) return;
		try {
			await $flipper.sendButtonPress('BACK');
			await new Promise((r) => setTimeout(r, 300));
			await $flipper.sendButtonPress('BACK');
			await new Promise((r) => setTimeout(r, 300));
			await $flipper.exitApp();
			addLog('info', 'ir', 'IR app closed');
		} catch (err) {
			addLog('error', 'ir', `Stop failed: ${(err as Error).message}`);
		}
		sending = false;
	}

	async function deleteRemote(remote: IrSignal): Promise<void> {
		if (!$flipper) return;
		if (!confirm(`Delete "${remote.fileName}"?`)) return;
		try {
			await $flipper.deleteFile(remote.filePath);
			addLog('info', 'ir', `Deleted ${remote.fileName}`);
			if (selectedRemote?.filePath === remote.filePath) selectedRemote = null;
			await loadRemotes();
		} catch (err) {
			addLog('error', 'ir', `Delete failed: ${(err as Error).message}`);
		}
	}

	async function downloadRemote(remote: IrSignal): Promise<void> {
		if (!$flipper) return;
		try {
			const data = await $flipper.readFile(remote.filePath);
			const blob = new Blob([data], { type: 'text/plain' });
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url; a.download = remote.fileName; a.click();
			URL.revokeObjectURL(url);
			addLog('info', 'ir', `Downloaded ${remote.fileName}`);
		} catch (err) {
			addLog('error', 'ir', `Download failed: ${(err as Error).message}`);
		}
	}

	async function handleUpload(event: Event): Promise<void> {
		const target = event.target as HTMLInputElement;
		if (!target.files?.length || !$flipper) return;
		const file = target.files[0];
		if (!file.name.endsWith('.ir')) {
			addLog('error', 'ir', 'Only .ir files allowed');
			target.value = ''; return;
		}
		try {
			const data = new Uint8Array(await file.arrayBuffer());
			await $flipper.writeFile(`${IR_PATH}/${file.name}`, data);
			addLog('info', 'ir', `Uploaded ${file.name}`);
			await loadRemotes();
		} catch (err) {
			addLog('error', 'ir', `Upload failed: ${(err as Error).message}`);
		}
		target.value = '';
	}
</script>

<input type="file" accept=".ir" bind:this={fileInput} onchange={handleUpload} style="display:none" />

<div class="ir-manager">
	<div class="toolbar">
		<button onclick={() => fileInput.click()} disabled={!$isConnected}>UPLOAD .IR</button>
		<button onclick={loadRemotes} disabled={!$isConnected || loading}>REFRESH</button>
		{#if sending}
			<button class="danger" onclick={stopSend}>STOP</button>
		{/if}
	</div>

	<div class="content-area">
		<div class="remote-list">
			{#if loading}
				<div class="empty text-dim text-xs">Loading remotes<span class="loading-dots"></span></div>
			{:else if error}
				<div class="empty text-danger text-xs">{error}</div>
			{:else if remotes.length === 0}
				<div class="empty text-dim text-xs">
					No IR files found in {IR_PATH}<br />
					Record signals with your Flipper or upload .ir files
				</div>
			{:else}
				<table>
					<thead>
						<tr>
							<th>NAME</th>
							<th>SIGNALS</th>
							<th>SIZE</th>
							<th>ACT</th>
						</tr>
					</thead>
					<tbody>
						{#each remotes as remote}
							<tr class:selected={selectedRemote?.filePath === remote.filePath}>
								<td>
									<button class="name-link" onclick={() => selectedRemote = selectedRemote?.filePath === remote.filePath ? null : remote}>
										{remote.fileName.replace('.ir', '')}
									</button>
								</td>
								<td class="text-secondary text-xs">
									{remote.parsed ? `${remote.parsed.signals.length} signals` : '—'}
								</td>
								<td class="text-dim text-xs">{formatBytes(remote.size)}</td>
								<td class="actions">
									<button class="act-btn" onclick={() => downloadRemote(remote)} title="Download">DL</button>
									<button class="act-btn danger" onclick={() => deleteRemote(remote)} title="Delete">DEL</button>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
		</div>

		{#if selectedRemote?.parsed}
			{@const p = selectedRemote.parsed}
			<div class="detail-panel card">
				<div class="detail-header">
					<span class="text-primary text-sm">{selectedRemote.fileName}</span>
					<button class="text-xs" onclick={() => { selectedRemote = null; }}>X</button>
				</div>

				<p class="text-dim text-xs mb-sm">{p.signals.length} signal{p.signals.length !== 1 ? 's' : ''} in file</p>

				<div class="signal-buttons">
					{#each p.signals as sig}
						<button class="ir-btn"
							onclick={() => sendSignal(selectedRemote!, sig)}
							disabled={sending || !$isConnected}>
							<span class="ir-btn-name">{sig.name}</span>
							<span class="ir-btn-meta text-dim">
								{#if sig.type === 'parsed'}
									{sig.protocol}
								{:else}
									RAW {sig.frequency ? formatIrFrequency(sig.frequency) : ''}
								{/if}
							</span>
						</button>
					{/each}
				</div>

				{#if p.signals.length > 0}
					<div class="signal-detail mt-md">
						<span class="detail-label">SIGNAL DETAILS</span>
						{#each p.signals.slice(0, 20) as sig}
							<div class="sig-row">
								<span class="sig-name">{sig.name}</span>
								{#if sig.type === 'parsed'}
									<span class="text-info text-xs">{sig.protocol}</span>
									<span class="text-dim text-xs">A:{sig.address} C:{sig.command}</span>
								{:else}
									<span class="text-warning text-xs">RAW</span>
									{#if sig.data}
										<span class="text-dim text-xs">{sig.data.length} samples</span>
									{/if}
								{/if}
							</div>
						{/each}
						{#if p.signals.length > 20}
							<div class="text-dim text-xs mt-sm">...+{p.signals.length - 20} more</div>
						{/if}
					</div>
				{/if}
			</div>
		{/if}
	</div>
</div>

<style>
	.ir-manager { display: flex; flex-direction: column; gap: var(--spacing-sm); height: 100%; }
	.toolbar { display: flex; gap: var(--spacing-sm); flex-wrap: wrap; }

	.content-area { display: flex; gap: var(--spacing-md); flex: 1; overflow: hidden; }
	.remote-list { flex: 1; overflow-y: auto; }
	.detail-panel { width: 340px; overflow-y: auto; flex-shrink: 0; }

	.detail-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--spacing-sm); }
	.detail-label { font-size: 9px; color: var(--color-text-dim); letter-spacing: 1px; text-transform: uppercase; }

	.signal-buttons { display: grid; grid-template-columns: repeat(auto-fill, minmax(100px, 1fr)); gap: var(--spacing-xs); }
	.ir-btn {
		display: flex; flex-direction: column; align-items: center; gap: 2px;
		padding: var(--spacing-sm); text-align: center;
	}
	.ir-btn-name { font-size: var(--font-size-sm); }
	.ir-btn-meta { font-size: 8px; }

	.signal-detail { display: flex; flex-direction: column; gap: 2px; }
	.sig-row { display: flex; align-items: center; gap: var(--spacing-sm); padding: 3px 0; border-bottom: 1px solid rgba(30, 30, 53, 0.3); }
	.sig-name { font-size: var(--font-size-xs); color: var(--color-text); min-width: 80px; }

	.name-link { border: none; text-align: left; padding: 0; cursor: pointer; background: none; font-size: var(--font-size-sm); }
	.name-link:hover { color: var(--color-primary); text-decoration: underline; }
	.act-btn { padding: 2px 6px; font-size: 9px; }
	.actions { display: flex; gap: 4px; }
	.empty { padding: var(--spacing-lg); text-align: center; }
	tr.selected td { background: var(--color-bg-hover); }
</style>
