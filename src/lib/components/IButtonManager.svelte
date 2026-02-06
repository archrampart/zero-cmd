<script lang="ts">
	import { onMount } from 'svelte';
	import { flipper, isConnected, connectionState } from '$lib/stores/connection';
	import { addLog } from '$lib/stores/history';
	import { formatBytes } from '$lib/utils/bytes';
	import { parseIButtonFile, getProtocolInfo, formatKeyData } from '$lib/utils/ibutton';
	import type { IButtonKey, IButtonParsed, FileEntry } from '$lib/types';

	const IBUTTON_PATH = '/ext/ibutton';

	let keys = $state<IButtonKey[]>([]);
	let loading = $state(false);
	let error = $state<string | null>(null);
	let selectedKey = $state<IButtonKey | null>(null);
	let emulating = $state(false);
	let fileInput: HTMLInputElement;

	let prevConnected = $state(false);
	$effect(() => {
		if ($isConnected && !prevConnected && $flipper) {
			loadKeys();
		}
		prevConnected = $isConnected;
	});

	// Cleanup on component destroy
	onMount(() => {
		return () => {
			if (emulating) {
				const commands = $connectionState.commands;
				if (commands) {
					commands.sendButtonPress('BACK').catch(() => {});
					setTimeout(() => { commands.exitApp().catch(() => {}); }, 300);
				}
				emulating = false;
			}
		};
	});

	/** Start app with SYSTEM_LOCKED retry */
	async function tryStartApp(commands: any, appName: string, args: string): Promise<void> {
		try {
			await commands.startApp(appName, args);
		} catch (err: any) {
			if (err?.message?.includes('SYSTEM_LOCKED') || err?.message?.includes('APP_SYSTEM_LOCKED')) {
				addLog('info', 'ibutton', 'System locked — closing existing app...');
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

	async function scanDirectory(dir: string, results: IButtonKey[]): Promise<void> {
		if (!$flipper) return;
		const entries = await $flipper.listDirectory(dir);
		for (const entry of entries) {
			const fullPath = `${dir}/${entry.name}`;
			if (entry.type === 'DIR') {
				if (!entry.name.startsWith('.')) await scanDirectory(fullPath, results);
			} else if (entry.name.endsWith('.ibtn')) {
				let parsed: IButtonParsed | null = null;
				try {
					const data = await $flipper!.readFile(fullPath);
					parsed = parseIButtonFile(new TextDecoder().decode(data));
				} catch { /* show file anyway */ }
				const relativePath = fullPath.replace(IBUTTON_PATH + '/', '');
				results.push({ fileName: relativePath, filePath: fullPath, size: entry.size, parsed });
			}
		}
	}

	async function loadKeys(): Promise<void> {
		if (!$flipper) return;
		loading = true;
		error = null;
		addLog('command', 'ibutton', `SCAN ${IBUTTON_PATH}`);

		try {
			try { await $flipper.stat(IBUTTON_PATH); } catch { await $flipper.mkdir(IBUTTON_PATH); }

			const loaded: IButtonKey[] = [];
			await scanDirectory(IBUTTON_PATH, loaded);

			keys = loaded;
			addLog('response', 'ibutton', `${loaded.length} keys found`);
		} catch (err) {
			error = (err as Error).message;
			addLog('error', 'ibutton', `Load failed: ${error}`);
		} finally {
			loading = false;
		}
	}

	async function emulateKey(key: IButtonKey): Promise<void> {
		if (!$flipper || emulating) return;
		emulating = true;
		addLog('command', 'ibutton', `EMULATE ${key.fileName}`);
		try {
			await tryStartApp($flipper, 'iButton', key.filePath);
			addLog('info', 'ibutton', `Opened: ${key.fileName}`);
			await new Promise((r) => setTimeout(r, 1500));
			// Navigate to Emulate (full button press cycle)
			await $flipper!.sendButtonPress('DOWN');
			await new Promise((r) => setTimeout(r, 300));
			await $flipper!.sendButtonPress('OK');
			addLog('info', 'ibutton', 'Emulation started');
		} catch (err) {
			addLog('error', 'ibutton', `Emulate failed: ${(err as Error).message}`);
			emulating = false;
		}
	}

	async function stopEmulate(): Promise<void> {
		if (!$flipper) return;
		try {
			await $flipper.sendButtonPress('BACK');
			await new Promise((r) => setTimeout(r, 300));
			await $flipper.sendButtonPress('BACK');
			await new Promise((r) => setTimeout(r, 300));
			await $flipper.exitApp();
			addLog('info', 'ibutton', 'Emulation stopped');
		} catch (err) {
			addLog('error', 'ibutton', `Stop failed: ${(err as Error).message}`);
		}
		emulating = false;
	}

	async function deleteKey(key: IButtonKey): Promise<void> {
		if (!$flipper) return;
		if (!confirm(`Delete "${key.fileName}"?`)) return;
		try {
			await $flipper.deleteFile(key.filePath);
			addLog('info', 'ibutton', `Deleted ${key.fileName}`);
			if (selectedKey?.filePath === key.filePath) selectedKey = null;
			await loadKeys();
		} catch (err) {
			addLog('error', 'ibutton', `Delete failed: ${(err as Error).message}`);
		}
	}

	async function downloadKey(key: IButtonKey): Promise<void> {
		if (!$flipper) return;
		try {
			const data = await $flipper.readFile(key.filePath);
			const blob = new Blob([data], { type: 'text/plain' });
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url; a.download = key.fileName; a.click();
			URL.revokeObjectURL(url);
			addLog('info', 'ibutton', `Downloaded ${key.fileName}`);
		} catch (err) {
			addLog('error', 'ibutton', `Download failed: ${(err as Error).message}`);
		}
	}

	async function handleUpload(event: Event): Promise<void> {
		const target = event.target as HTMLInputElement;
		if (!target.files?.length || !$flipper) return;
		const file = target.files[0];
		if (!file.name.endsWith('.ibtn')) {
			addLog('error', 'ibutton', 'Only .ibtn files allowed');
			target.value = ''; return;
		}
		try {
			const data = new Uint8Array(await file.arrayBuffer());
			await $flipper.writeFile(`${IBUTTON_PATH}/${file.name}`, data);
			addLog('info', 'ibutton', `Uploaded ${file.name}`);
			await loadKeys();
		} catch (err) {
			addLog('error', 'ibutton', `Upload failed: ${(err as Error).message}`);
		}
		target.value = '';
	}
</script>

<input type="file" accept=".ibtn" bind:this={fileInput} onchange={handleUpload} style="display:none" />

<div class="ibtn-manager">
	<div class="toolbar">
		<button onclick={() => fileInput.click()} disabled={!$isConnected}>UPLOAD .IBTN</button>
		<button onclick={loadKeys} disabled={!$isConnected || loading}>REFRESH</button>
		{#if emulating}
			<button class="danger" onclick={stopEmulate}>STOP EMULATE</button>
		{/if}
	</div>

	<div class="content-area">
		<div class="key-list">
			{#if loading}
				<div class="empty text-dim text-xs">Loading keys<span class="loading-dots"></span></div>
			{:else if error}
				<div class="empty text-danger text-xs">{error}</div>
			{:else if keys.length === 0}
				<div class="empty text-dim text-xs">
					No iButton keys found in {IBUTTON_PATH}<br />
					Read keys with your Flipper or upload .ibtn files
				</div>
			{:else}
				<div class="key-grid">
					{#each keys as key}
						<div class="key-card card" class:selected={selectedKey?.filePath === key.filePath}>
							<button class="key-card-btn" onclick={() => selectedKey = selectedKey?.filePath === key.filePath ? null : key}>
								<div class="key-icon">
									<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.5">
										<circle cx="12" cy="8" r="6" />
										<line x1="12" y1="14" x2="12" y2="22" />
										<line x1="12" y1="18" x2="15" y2="18" />
										<line x1="12" y1="20" x2="15" y2="20" />
									</svg>
								</div>
								<span class="key-name">{key.fileName.replace('.ibtn', '')}</span>
								{#if key.parsed}
									<span class="key-proto text-info">{key.parsed.protocol}</span>
									<span class="key-data text-primary">{formatKeyData(key.parsed.keyData)}</span>
								{:else}
									<span class="key-proto text-dim">Unknown</span>
								{/if}
							</button>
							<div class="key-actions">
								<button class="act-btn secondary" onclick={() => emulateKey(key)}
									disabled={emulating || !$isConnected} title="Emulate">EMU</button>
								<button class="act-btn" onclick={() => downloadKey(key)} title="Download">DL</button>
								<button class="act-btn danger" onclick={() => deleteKey(key)} title="Delete">DEL</button>
							</div>
						</div>
					{/each}
				</div>
			{/if}
		</div>

		{#if selectedKey?.parsed}
			{@const p = selectedKey.parsed}
			<div class="detail-panel card">
				<div class="detail-header">
					<span class="text-primary text-sm">{selectedKey.fileName}</span>
					<button class="text-xs" onclick={() => { selectedKey = null; }}>X</button>
				</div>

				<div class="detail-grid">
					<div class="detail-row">
						<span class="detail-label">PROTOCOL</span>
						<span class="detail-value text-info">{p.protocol}</span>
					</div>
					<div class="detail-row">
						<span class="detail-label">DESCRIPTION</span>
						<span class="detail-value text-dim">{getProtocolInfo(p.protocol)}</span>
					</div>
					<div class="detail-row">
						<span class="detail-label">KEY DATA</span>
						<span class="detail-value text-primary">{formatKeyData(p.keyData)}</span>
					</div>
					<div class="detail-row">
						<span class="detail-label">FILE SIZE</span>
						<span class="detail-value">{formatBytes(selectedKey.size)}</span>
					</div>
				</div>
			</div>
		{/if}
	</div>
</div>

<style>
	.ibtn-manager { display: flex; flex-direction: column; gap: var(--spacing-sm); height: 100%; }
	.toolbar { display: flex; gap: var(--spacing-sm); flex-wrap: wrap; }

	.content-area { display: flex; gap: var(--spacing-md); flex: 1; overflow: hidden; }
	.key-list { flex: 1; overflow-y: auto; }
	.detail-panel { width: 300px; overflow-y: auto; flex-shrink: 0; }

	.detail-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--spacing-md); }
	.detail-grid { display: flex; flex-direction: column; gap: var(--spacing-xs); }
	.detail-row { display: flex; justify-content: space-between; align-items: center; padding: 4px 0; border-bottom: 1px solid rgba(30, 30, 53, 0.5); }
	.detail-label { font-size: 9px; color: var(--color-text-dim); letter-spacing: 1px; text-transform: uppercase; }
	.detail-value { font-size: var(--font-size-sm); color: var(--color-text); }

	.key-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: var(--spacing-sm); }
	.key-card { padding: var(--spacing-sm); display: flex; flex-direction: column; gap: var(--spacing-xs); }
	.key-card.selected { border-color: var(--color-primary-dim); }
	.key-card-btn {
		display: flex; flex-direction: column; align-items: center; gap: 4px;
		border: none; background: none; padding: var(--spacing-sm); cursor: pointer;
		text-transform: none; letter-spacing: 0;
	}
	.key-card-btn:hover { background: var(--color-bg-hover); border-radius: var(--radius-sm); }
	.key-icon { color: var(--color-secondary); margin-bottom: 4px; }
	.key-name { font-size: var(--font-size-sm); color: var(--color-text-bright); font-weight: 600; }
	.key-proto { font-size: 9px; }
	.key-data { font-size: 8px; letter-spacing: 0.5px; word-break: break-all; text-align: center; }
	.key-actions { display: flex; justify-content: center; gap: 4px; }

	.act-btn { padding: 2px 6px; font-size: 9px; }
	.empty { padding: var(--spacing-lg); text-align: center; }
</style>
