<script lang="ts">
	import { flipper, isConnected } from '$lib/stores/connection';
	import { addLog } from '$lib/stores/history';
	import { formatBytes } from '$lib/utils/bytes';
	import { validateScript, getScriptStats, DUCKY_TEMPLATES, type BadUsbScript } from '$lib/utils/badusb';

	const BADUSB_PATH = '/ext/badusb';

	let scripts = $state<BadUsbScript[]>([]);
	let loading = $state(false);
	let error = $state<string | null>(null);
	let selectedScript = $state<BadUsbScript | null>(null);
	let executing = $state(false);
	let fileInput: HTMLInputElement;

	// Editor state
	let editorContent = $state('');
	let editorFileName = $state('');
	let editorDirty = $state(false);
	let showTemplates = $state(false);
	let validationErrors = $state<{ line: number; error: string }[]>([]);

	let prevConnected = $state(false);
	$effect(() => {
		if ($isConnected && !prevConnected && $flipper) {
			loadScripts();
		}
		prevConnected = $isConnected;
	});

	// Validate on content change
	$effect(() => {
		if (editorContent) {
			validationErrors = validateScript(editorContent);
		} else {
			validationErrors = [];
		}
	});

	async function scanDirectory(dir: string, results: BadUsbScript[]): Promise<void> {
		if (!$flipper) return;
		const entries = await $flipper.listDirectory(dir);

		for (const entry of entries) {
			const fullPath = `${dir}/${entry.name}`;
			if (entry.type === 'DIR') {
				if (!entry.name.startsWith('.')) {
					await scanDirectory(fullPath, results);
				}
			} else if (entry.name.endsWith('.txt') || entry.name.endsWith('.ducky') || entry.name.endsWith('.js')) {
				const relativePath = fullPath.replace(BADUSB_PATH + '/', '');
				results.push({
					fileName: relativePath,
					filePath: fullPath,
					size: entry.size,
					content: null,
					lineCount: 0
				});
			}
		}
	}

	async function loadScripts(): Promise<void> {
		if (!$flipper) return;
		loading = true;
		error = null;
		addLog('command', 'badusb', `SCAN ${BADUSB_PATH}`);

		try {
			try {
				await $flipper.stat(BADUSB_PATH);
			} catch {
				await $flipper.mkdir(BADUSB_PATH);
			}

			const loaded: BadUsbScript[] = [];
			await scanDirectory(BADUSB_PATH, loaded);
			scripts = loaded;
			addLog('response', 'badusb', `${loaded.length} scripts found`);
		} catch (err) {
			error = (err as Error).message;
			addLog('error', 'badusb', `Load failed: ${error}`);
		} finally {
			loading = false;
		}
	}

	async function openScript(script: BadUsbScript): Promise<void> {
		if (!$flipper) return;

		try {
			const data = await $flipper.readFile(script.filePath);
			const content = new TextDecoder().decode(data);
			script.content = content;
			script.lineCount = content.split('\n').length;

			selectedScript = script;
			editorContent = content;
			editorFileName = script.fileName;
			editorDirty = false;
			addLog('command', 'badusb', `OPEN ${script.fileName}`);
		} catch (err) {
			addLog('error', 'badusb', `Open failed: ${(err as Error).message}`);
		}
	}

	async function saveScript(): Promise<void> {
		if (!$flipper || !selectedScript) return;

		try {
			const data = new TextEncoder().encode(editorContent);
			await $flipper.writeFile(selectedScript.filePath, data);
			selectedScript.content = editorContent;
			selectedScript.size = data.length;
			selectedScript.lineCount = editorContent.split('\n').length;
			editorDirty = false;
			addLog('info', 'badusb', `Saved ${selectedScript.fileName}`);
		} catch (err) {
			addLog('error', 'badusb', `Save failed: ${(err as Error).message}`);
		}
	}

	async function executeScript(): Promise<void> {
		if (!$flipper || !selectedScript || executing) return;

		if (editorDirty) {
			await saveScript();
		}

		executing = true;
		addLog('command', 'badusb', `EXECUTE ${selectedScript.fileName}`);

		try {
			await $flipper.startApp('Bad USB', selectedScript.filePath);
			addLog('info', 'badusb', 'BadUSB app started, press OK on Flipper to run');

			// Wait for app to load, then press OK to start
			await new Promise((r) => setTimeout(r, 1500));
			await $flipper!.sendButtonPress('OK');
			addLog('info', 'badusb', 'Script execution started');
		} catch (err) {
			addLog('error', 'badusb', `Execute failed: ${(err as Error).message}`);
		} finally {
			executing = false;
		}
	}

	async function stopExecution(): Promise<void> {
		if (!$flipper) return;
		try {
			await $flipper.sendButtonPress('BACK');
			await new Promise((r) => setTimeout(r, 300));
			await $flipper.exitApp();
			addLog('info', 'badusb', 'Execution stopped');
		} catch (err) {
			addLog('error', 'badusb', `Stop failed: ${(err as Error).message}`);
		}
		executing = false;
	}

	async function deleteScript(script: BadUsbScript): Promise<void> {
		if (!$flipper) return;
		if (!confirm(`Delete "${script.fileName}"?`)) return;

		try {
			await $flipper.deleteFile(script.filePath);
			addLog('info', 'badusb', `Deleted ${script.fileName}`);
			if (selectedScript?.filePath === script.filePath) {
				selectedScript = null;
				editorContent = '';
				editorFileName = '';
			}
			await loadScripts();
		} catch (err) {
			addLog('error', 'badusb', `Delete failed: ${(err as Error).message}`);
		}
	}

	async function downloadScript(script: BadUsbScript): Promise<void> {
		if (!$flipper) return;
		try {
			const data = await $flipper.readFile(script.filePath);
			const blob = new Blob([data], { type: 'text/plain' });
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = script.fileName;
			a.click();
			URL.revokeObjectURL(url);
			addLog('info', 'badusb', `Downloaded ${script.fileName}`);
		} catch (err) {
			addLog('error', 'badusb', `Download failed: ${(err as Error).message}`);
		}
	}

	async function handleUpload(event: Event): Promise<void> {
		const target = event.target as HTMLInputElement;
		if (!target.files?.length || !$flipper) return;
		const file = target.files[0];

		const remotePath = `${BADUSB_PATH}/${file.name}`;
		addLog('command', 'badusb', `UPLOAD ${remotePath}`);

		try {
			const data = new Uint8Array(await file.arrayBuffer());
			await $flipper.writeFile(remotePath, data);
			addLog('info', 'badusb', `Uploaded ${file.name}`);
			await loadScripts();
		} catch (err) {
			addLog('error', 'badusb', `Upload failed: ${(err as Error).message}`);
		}
		target.value = '';
	}

	function newScript(): void {
		selectedScript = null;
		editorContent = 'REM New DuckyScript\nDELAY 500\n';
		editorFileName = 'new_script.txt';
		editorDirty = true;
	}

	async function saveAsNew(): Promise<void> {
		if (!$flipper) return;
		const name = prompt('Script filename:', editorFileName);
		if (!name) return;

		const fileName = name.endsWith('.txt') ? name : `${name}.txt`;
		const remotePath = `${BADUSB_PATH}/${fileName}`;

		try {
			const data = new TextEncoder().encode(editorContent);
			await $flipper.writeFile(remotePath, data);
			addLog('info', 'badusb', `Saved new script: ${fileName}`);
			await loadScripts();

			// Select the new script
			const newScript = scripts.find((s) => s.filePath === remotePath);
			if (newScript) {
				await openScript(newScript);
			}
		} catch (err) {
			addLog('error', 'badusb', `Save failed: ${(err as Error).message}`);
		}
	}

	function loadTemplate(template: (typeof DUCKY_TEMPLATES)[0]): void {
		editorContent = template.script;
		editorFileName = `${template.name.toLowerCase().replace(/\s+/g, '_')}.txt`;
		editorDirty = true;
		selectedScript = null;
		showTemplates = false;
	}

	function handleEditorInput(e: Event): void {
		editorContent = (e.target as HTMLTextAreaElement).value;
		editorDirty = true;
	}

	$effect(() => {
		// Get stats for display
		return () => {};
	});
</script>

<input type="file" accept=".txt,.ducky,.js" bind:this={fileInput} onchange={handleUpload} style="display:none" />

<div class="badusb-manager">
	<!-- Toolbar -->
	<div class="toolbar">
		<button onclick={() => fileInput.click()} disabled={!$isConnected}>UPLOAD</button>
		<button onclick={loadScripts} disabled={!$isConnected || loading}>REFRESH</button>
		<button onclick={newScript}>NEW</button>
		<button onclick={() => { showTemplates = !showTemplates; }}>TEMPLATES</button>
		{#if executing}
			<button class="danger" onclick={stopExecution}>STOP</button>
		{/if}
	</div>

	{#if showTemplates}
		<div class="templates-bar">
			{#each DUCKY_TEMPLATES as tmpl}
				<button class="template-chip" onclick={() => loadTemplate(tmpl)} title={tmpl.description}>
					{tmpl.name}
				</button>
			{/each}
		</div>
	{/if}

	<div class="content-area">
		<!-- Script list -->
		<div class="script-list">
			{#if loading}
				<div class="empty text-dim text-xs">Loading scripts<span class="loading-dots"></span></div>
			{:else if error}
				<div class="empty text-danger text-xs">{error}</div>
			{:else if scripts.length === 0}
				<div class="empty text-dim text-xs">
					No scripts in {BADUSB_PATH}<br />
					Create new or upload .txt files
				</div>
			{:else}
				<div class="file-list">
					{#each scripts as script}
						<div
							class="file-item"
							class:selected={selectedScript?.filePath === script.filePath}
						>
							<button class="file-name" onclick={() => openScript(script)}>
								{script.fileName}
							</button>
							<span class="text-dim text-xs">{formatBytes(script.size)}</span>
							<div class="file-actions">
								<button class="act-btn" onclick={() => downloadScript(script)} title="Download">DL</button>
								<button class="act-btn danger" onclick={() => deleteScript(script)} title="Delete">DEL</button>
							</div>
						</div>
					{/each}
				</div>
			{/if}
		</div>

		<!-- Editor -->
		<div class="editor-area">
			<div class="editor-header">
				<span class="text-primary text-sm">
					{editorFileName || 'No script selected'}
					{#if editorDirty}
						<span class="text-warning">*</span>
					{/if}
				</span>
				<div class="editor-actions">
					{#if selectedScript}
						<button onclick={saveScript} disabled={!editorDirty || !$isConnected}>SAVE</button>
					{:else if editorContent}
						<button onclick={saveAsNew} disabled={!$isConnected}>SAVE AS</button>
					{/if}
					<button class="filled" onclick={executeScript}
						disabled={!$isConnected || !editorContent || executing}>
						{executing ? 'RUNNING...' : 'RUN ▶'}
					</button>
				</div>
			</div>

			<textarea
				class="script-editor"
				value={editorContent}
				oninput={handleEditorInput}
				placeholder="Enter DuckyScript here...&#10;&#10;REM This is a comment&#10;DELAY 500&#10;STRING Hello World&#10;ENTER"
				spellcheck="false"
			></textarea>

			<!-- Status bar -->
			<div class="editor-status">
				{#if editorContent}
					{@const stats = getScriptStats(editorContent)}
					<span class="text-dim text-xs">
						{stats.lines} lines · {stats.commands} cmds · {stats.strings} strings · ~{Math.round(stats.totalDelay / 1000)}s delay
					</span>
				{/if}
				{#if validationErrors.length > 0}
					<span class="text-danger text-xs">
						{validationErrors.length} error{validationErrors.length > 1 ? 's' : ''}:
						L{validationErrors[0].line} {validationErrors[0].error}
					</span>
				{:else if editorContent}
					<span class="text-primary text-xs">✓ Valid</span>
				{/if}
			</div>
		</div>
	</div>
</div>

<style>
	.badusb-manager { display: flex; flex-direction: column; gap: var(--spacing-sm); height: 100%; }

	.toolbar { display: flex; gap: var(--spacing-sm); flex-wrap: wrap; }

	.templates-bar { display: flex; gap: var(--spacing-xs); flex-wrap: wrap; padding: var(--spacing-xs) 0; }
	.template-chip {
		font-size: 10px;
		padding: 3px 10px;
		border: 1px solid var(--color-secondary);
		border-radius: 12px;
		color: var(--color-secondary);
		background: transparent;
		cursor: pointer;
	}
	.template-chip:hover { background: rgba(255, 149, 0, 0.1); }

	.content-area { display: flex; gap: var(--spacing-md); flex: 1; overflow: hidden; min-height: 0; }

	.script-list { width: 240px; flex-shrink: 0; overflow-y: auto; }
	.file-list { display: flex; flex-direction: column; gap: 2px; }
	.file-item {
		display: flex; align-items: center; gap: var(--spacing-xs);
		padding: 4px var(--spacing-xs);
		border-radius: var(--radius-sm);
		border: 1px solid transparent;
	}
	.file-item.selected { border-color: var(--color-primary); background: rgba(0, 255, 65, 0.03); }
	.file-name {
		flex: 1; text-align: left; border: none; background: none; padding: 0;
		font-size: var(--font-size-xs); color: var(--color-text); cursor: pointer;
		overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
	}
	.file-name:hover { color: var(--color-primary); }
	.file-actions { display: flex; gap: 2px; }
	.act-btn { padding: 1px 4px; font-size: 9px; }
	.empty { padding: var(--spacing-lg); text-align: center; }

	.editor-area { flex: 1; display: flex; flex-direction: column; gap: var(--spacing-xs); min-width: 0; }
	.editor-header { display: flex; justify-content: space-between; align-items: center; }
	.editor-actions { display: flex; gap: var(--spacing-xs); }

	.script-editor {
		flex: 1;
		resize: none;
		font-family: var(--font-mono);
		font-size: 13px;
		line-height: 1.5;
		padding: var(--spacing-sm);
		background: var(--color-bg);
		border: 1px solid var(--color-border);
		color: var(--color-primary);
		border-radius: var(--radius-sm);
		tab-size: 4;
		min-height: 200px;
	}
	.script-editor::placeholder { color: var(--color-text-dim); }
	.script-editor:focus { border-color: var(--color-primary); outline: none; }

	.editor-status {
		display: flex; justify-content: space-between; align-items: center;
		padding: 2px var(--spacing-xs);
		min-height: 20px;
	}
</style>
