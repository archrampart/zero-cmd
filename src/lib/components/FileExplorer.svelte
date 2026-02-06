<script lang="ts">
	import { flipper, isConnected } from '$lib/stores/connection';
	import { fileManager } from '$lib/stores/modules';
	import { addLog } from '$lib/stores/history';
	import { formatBytes } from '$lib/utils/bytes';
	import type { FileEntry } from '$lib/types';

	let fileInput: HTMLInputElement;
	let newFolderName = $state('');
	let showNewFolder = $state(false);
	let previewContent = $state<string | null>(null);
	let previewFileName = $state<string | null>(null);

	const TEXT_EXTS = new Set([
		'.sub', '.nfc', '.rfid', '.ir', '.ibtn', '.txt', '.js', '.py',
		'.json', '.cfg', '.log', '.csv', '.md', '.sh', '.bat'
	]);

	let currentPath = $derived($fileManager.currentPath);
	let entries = $derived($fileManager.entries);
	let loading = $derived($fileManager.loading);

	let sortedEntries = $derived.by(() => {
		return [...entries].sort((a, b) => {
			if (a.type !== b.type) return a.type === 'DIR' ? -1 : 1;
			return a.name.localeCompare(b.name);
		});
	});

	let pathSegments = $derived(
		currentPath.split('/').filter(Boolean).map((seg, i, arr) => ({
			name: seg,
			path: '/' + arr.slice(0, i + 1).join('/')
		}))
	);

	let prevConnected = $state(false);
	$effect(() => {
		if ($isConnected && !prevConnected && $flipper) {
			loadDirectory(currentPath);
		}
		prevConnected = $isConnected;
	});

	async function loadDirectory(path: string): Promise<void> {
		if (!$flipper) return;
		fileManager.update(s => ({ ...s, loading: true, error: null }));
		addLog('command', 'storage', `LIST ${path}`);

		try {
			const items = await $flipper.listDirectory(path);
			fileManager.update(s => ({
				...s, currentPath: path, entries: items, loading: false
			}));
			addLog('response', 'storage', `${items.length} entries`);
		} catch (err) {
			fileManager.update(s => ({ ...s, loading: false, error: (err as Error).message }));
			addLog('error', 'storage', `List failed: ${(err as Error).message}`);
		}
		previewContent = null;
	}

	function navigateTo(entry: FileEntry) {
		if (entry.type === 'DIR') {
			const newPath = currentPath === '/' ? `/${entry.name}` : `${currentPath}/${entry.name}`;
			loadDirectory(newPath);
		} else {
			previewFile(entry);
		}
	}

	function navigateUp() {
		if (currentPath === '/ext' || currentPath === '/int') return;
		const parent = currentPath.substring(0, currentPath.lastIndexOf('/')) || '/';
		loadDirectory(parent);
	}

	function getExt(name: string): string {
		const dot = name.lastIndexOf('.');
		return dot >= 0 ? name.substring(dot).toLowerCase() : '';
	}

	async function previewFile(entry: FileEntry) {
		if (!$flipper) return;
		const ext = getExt(entry.name);
		if (!TEXT_EXTS.has(ext)) {
			previewContent = `[Binary file: ${formatBytes(entry.size)}]`;
			previewFileName = entry.name;
			return;
		}
		if (entry.size > 100_000) {
			previewContent = `[Too large: ${formatBytes(entry.size)}]`;
			previewFileName = entry.name;
			return;
		}
		try {
			const data = await $flipper.readFile(`${currentPath}/${entry.name}`);
			previewContent = new TextDecoder().decode(data);
			previewFileName = entry.name;
		} catch (err) {
			previewContent = `[Error: ${(err as Error).message}]`;
			previewFileName = entry.name;
		}
	}

	async function downloadFile(entry: FileEntry) {
		if (!$flipper) return;
		addLog('command', 'storage', `DOWNLOAD ${entry.name}`);
		try {
			const data = await $flipper.readFile(`${currentPath}/${entry.name}`);
			const blob = new Blob([data]);
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url; a.download = entry.name; a.click();
			URL.revokeObjectURL(url);
			addLog('info', 'storage', `Downloaded ${entry.name} (${formatBytes(data.length)})`);
		} catch (err) {
			addLog('error', 'storage', `Download failed: ${(err as Error).message}`);
		}
	}

	async function handleFileSelected(event: Event) {
		const target = event.target as HTMLInputElement;
		if (!target.files?.length || !$flipper) return;
		const file = target.files[0];
		const remotePath = `${currentPath}/${file.name}`;
		addLog('command', 'storage', `UPLOAD ${remotePath}`);
		try {
			const data = new Uint8Array(await file.arrayBuffer());
			await $flipper.writeFile(remotePath, data);
			addLog('info', 'storage', `Uploaded ${file.name}`);
			await loadDirectory(currentPath);
		} catch (err) {
			addLog('error', 'storage', `Upload failed: ${(err as Error).message}`);
		}
		target.value = '';
	}

	async function createFolder() {
		if (!$flipper || !newFolderName.trim()) return;
		const path = `${currentPath}/${newFolderName.trim()}`;
		try {
			await $flipper.mkdir(path);
			addLog('info', 'storage', `Created: ${newFolderName}`);
			showNewFolder = false; newFolderName = '';
			await loadDirectory(currentPath);
		} catch (err) {
			addLog('error', 'storage', `mkdir failed: ${(err as Error).message}`);
		}
	}

	async function deleteEntry(entry: FileEntry) {
		if (!$flipper) return;
		if (!confirm(`Delete "${entry.name}"?`)) return;
		try {
			await $flipper.deleteFile(`${currentPath}/${entry.name}`, entry.type === 'DIR');
			addLog('info', 'storage', `Deleted ${entry.name}`);
			await loadDirectory(currentPath);
		} catch (err) {
			addLog('error', 'storage', `Delete failed: ${(err as Error).message}`);
		}
	}
</script>

<input type="file" bind:this={fileInput} onchange={handleFileSelected} style="display:none" />

<div class="file-explorer">
	<div class="volume-selector">
		<button class:active={currentPath.startsWith('/ext')} onclick={() => loadDirectory('/ext')}>SD CARD</button>
		<button class:active={currentPath.startsWith('/int')} onclick={() => loadDirectory('/int')}>INTERNAL</button>
	</div>

	<div class="breadcrumb">
		<button class="bc-seg" onclick={() => loadDirectory('/')}>root</button>
		{#each pathSegments as seg}
			<span class="bc-sep">/</span>
			<button class="bc-seg" onclick={() => loadDirectory(seg.path)}>{seg.name}</button>
		{/each}
	</div>

	<div class="toolbar">
		<button onclick={navigateUp}>.. UP</button>
		<button onclick={() => fileInput.click()}>UPLOAD</button>
		<button onclick={() => { showNewFolder = true; }}>NEW DIR</button>
		<button onclick={() => loadDirectory(currentPath)}>REFRESH</button>
	</div>

	{#if showNewFolder}
		<div class="new-folder">
			<input bind:value={newFolderName} placeholder="Folder name..."
				onkeydown={(e) => e.key === 'Enter' && createFolder()} />
			<button onclick={createFolder}>OK</button>
			<button class="danger" onclick={() => { showNewFolder = false; }}>X</button>
		</div>
	{/if}

	<div class="file-content">
		<div class="file-list">
			{#if loading}
				<div class="empty text-dim text-xs">Loading<span class="loading-dots"></span></div>
			{:else if $fileManager.error}
				<div class="empty text-danger text-xs">{$fileManager.error}</div>
			{:else if sortedEntries.length === 0}
				<div class="empty text-dim text-xs">Empty directory</div>
			{:else}
				<table>
					<thead>
						<tr><th>TYPE</th><th>NAME</th><th>SIZE</th><th>ACT</th></tr>
					</thead>
					<tbody>
						{#each sortedEntries as entry}
							<tr>
								<td>
									<span class={entry.type === 'DIR' ? 'text-secondary' : 'text-primary'}>
										{entry.type === 'DIR' ? 'DIR' : 'FILE'}
									</span>
								</td>
								<td>
									<button class="name-link" onclick={() => navigateTo(entry)}>
										{entry.name}
									</button>
								</td>
								<td class="text-dim text-xs">
									{entry.type === 'DIR' ? '-' : formatBytes(entry.size)}
								</td>
								<td class="actions">
									{#if entry.type === 'FILE'}
										<button class="act-btn" onclick={() => downloadFile(entry)}>DL</button>
									{/if}
									<button class="act-btn danger" onclick={() => deleteEntry(entry)}>DEL</button>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
		</div>

		{#if previewContent !== null}
			<div class="preview card">
				<div class="preview-header">
					<span class="text-primary text-sm">{previewFileName}</span>
					<button class="text-xs" onclick={() => { previewContent = null; }}>X</button>
				</div>
				<pre class="preview-body">{previewContent}</pre>
			</div>
		{/if}
	</div>
</div>

<style>
	.file-explorer { display: flex; flex-direction: column; gap: var(--spacing-sm); height: 100%; }
	.volume-selector { display: flex; gap: var(--spacing-sm); }
	.volume-selector button.active { background: var(--color-primary-glow); border-color: var(--color-primary); }
	.breadcrumb { display: flex; align-items: center; gap: 2px; font-size: var(--font-size-sm); flex-wrap: wrap; }
	.bc-seg { border: none; padding: 2px 4px; font-size: var(--font-size-sm); background: none; }
	.bc-seg:hover { color: var(--color-primary); }
	.bc-sep { color: var(--color-text-dim); }
	.toolbar { display: flex; gap: var(--spacing-sm); flex-wrap: wrap; }
	.new-folder { display: flex; gap: var(--spacing-sm); align-items: center; }
	.new-folder input { flex: 1; max-width: 250px; }
	.file-content { display: flex; gap: var(--spacing-md); flex: 1; overflow: hidden; }
	.file-list { flex: 1; overflow-y: auto; }
	.preview { width: 350px; overflow-y: auto; flex-shrink: 0; }
	.preview-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--spacing-sm); }
	.preview-body { font-size: var(--font-size-xs); color: var(--color-text-dim); white-space: pre-wrap; word-break: break-all; max-height: 500px; overflow-y: auto; }
	.name-link { border: none; text-align: left; padding: 0; cursor: pointer; background: none; font-size: var(--font-size-sm); }
	.name-link:hover { color: var(--color-primary); text-decoration: underline; }
	.act-btn { padding: 2px 6px; font-size: 9px; }
	.actions { display: flex; gap: 4px; }
	.empty { padding: var(--spacing-lg); text-align: center; }
</style>
