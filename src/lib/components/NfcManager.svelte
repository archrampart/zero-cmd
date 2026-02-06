<script lang="ts">
	import { onMount } from 'svelte';
	import { flipper, isConnected, connectionState } from '$lib/stores/connection';
	import { addLog } from '$lib/stores/history';
	import { formatBytes } from '$lib/utils/bytes';
	import { parseNfcFile, formatDeviceType, formatUid, getDataSize } from '$lib/utils/nfc';
	import { renderXbmToImageData, applyOrientation, parseColor, SCREEN_WIDTH, SCREEN_HEIGHT, SCREEN_BYTES } from '$lib/utils/screen';
	import { heatshrinkDecompress } from '$lib/utils/heatshrink';
	import type { NfcCard, NfcParsed, FileEntry, InputKey, ScreenColors } from '$lib/types';

	const NFC_PATH = '/ext/nfc';

	// Tab state
	type TabId = 'cards' | 'tools';
	let activeTab = $state<TabId>('cards');

	// Card list state
	let cards = $state<NfcCard[]>([]);
	let loading = $state(false);
	let error = $state<string | null>(null);
	let selectedCard = $state<NfcCard | null>(null);
	let emulating = $state(false);
	let fileInput: HTMLInputElement;

	// NFC Tools state (screen stream)
	type NfcMode = 'read' | 'detect_reader' | 'saved' | 'extra_actions' | 'idle';
	let nfcMode = $state<NfcMode>('idle');
	let nfcRunning = $state(false);
	let nfcStarting = $state(false);
	let nfcCanvas: HTMLCanvasElement;
	let nfcCtx: CanvasRenderingContext2D | null = $state(null);
	let nfcFps = $state(0);
	let nfcFrameCount = $state(0);
	let nfcFrameTimes: number[] = [];
	let _rawFrameCount = 0;
	let previousOnStreamMessage: any = null;
	let fpsInterval: ReturnType<typeof setInterval>;

	let prevConnected = $state(false);
	$effect(() => {
		if ($isConnected && !prevConnected && $flipper) {
			loadCards();
		}
		prevConnected = $isConnected;
	});

	// Initialize canvas context when it becomes available
	$effect(() => {
		if (nfcCanvas && !nfcCtx) {
			nfcCtx = nfcCanvas.getContext('2d');
		}
	});

	onMount(() => {
		fpsInterval = setInterval(() => {
			const now = performance.now();
			nfcFrameTimes = nfcFrameTimes.filter(t => now - t < 1000);
			nfcFps = nfcFrameTimes.length;
			nfcFrameCount = _rawFrameCount;
		}, 500);

		return () => {
			clearInterval(fpsInterval);
			if (nfcRunning) stopNfcTool();
			if (emulating) {
				const commands = $connectionState.commands;
				if (commands) {
					commands.sendButtonPress('BACK').catch(() => {});
					setTimeout(() => {
						commands.sendButtonPress('BACK').catch(() => {});
						setTimeout(() => { commands.exitApp().catch(() => {}); }, 300);
					}, 300);
				}
				emulating = false;
			}
		};
	});

	// =============== SCREEN STREAM ===============

	function processFrameData(rawData: Uint8Array): Uint8Array {
		if (rawData.length === SCREEN_BYTES) return rawData;
		if (rawData.length < SCREEN_BYTES && rawData.length > 0) {
			try {
				const decompressed = heatshrinkDecompress(rawData);
				if (decompressed.length >= SCREEN_BYTES) {
					return decompressed.subarray(0, SCREEN_BYTES);
				}
			} catch { /* ignore decompression errors */ }
		}
		return rawData;
	}

	function handleNfcFrame(msg: any): void {
		if (!msg.guiScreenFrame) return;
		const cvs = nfcCanvas || document.querySelector('.nfc-screen-canvas') as HTMLCanvasElement;
		const ctx = cvs?.getContext('2d');
		if (!ctx) return;
		const frame = msg.guiScreenFrame;
		if (!frame.data || frame.data.length === 0) return;

		const data = processFrameData(frame.data);
		const colors: ScreenColors = {
			fg: frame.fgColor ? parseColor(frame.fgColor) : { r: 0, g: 255, b: 65 },
			bg: frame.bgColor ? parseColor(frame.bgColor) : { r: 10, g: 10, b: 15 }
		};

		let imageData = renderXbmToImageData(data, colors);
		const orientation = frame.orientation || 0;
		imageData = applyOrientation(imageData, orientation);
		ctx.putImageData(imageData, 0, 0);

		nfcFrameTimes.push(performance.now());
		_rawFrameCount++;
	}

	// =============== APP CONTROL ===============

	/** Start app with SYSTEM_LOCKED retry */
	async function tryStartApp(commands: any, appName: string, args: string): Promise<void> {
		try {
			await commands.startApp(appName, args);
		} catch (err: any) {
			if (err?.message?.includes('SYSTEM_LOCKED') || err?.message?.includes('APP_SYSTEM_LOCKED')) {
				addLog('info', 'nfc', 'System locked — closing existing app...');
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

	// Momentum FW NFC main menu:
	// 0: Read
	// 1: Detect Reader
	// 2: Saved
	// 3: Extra Actions
	const NFC_MENU_POSITIONS: Record<NfcMode, number> = {
		read: 0,
		detect_reader: 1,
		saved: 2,
		extra_actions: 3,
		idle: -1
	};

	async function startNfcTool(mode: NfcMode): Promise<void> {
		if (!$flipper || nfcStarting) return;
		nfcStarting = true;
		nfcMode = mode;

		const rpc = $connectionState.rpc;
		const commands = $connectionState.commands;
		if (!rpc || !commands) { nfcStarting = false; return; }

		const modeLabel = mode.replace('_', ' ').toUpperCase();
		addLog('command', 'nfc', `Starting NFC ${modeLabel}`);

		try {
			// Step 1: Stop any existing screen stream
			previousOnStreamMessage = rpc.onStreamMessage;
			try { await commands.stopScreenStream(); } catch { /* ignore */ }
			await new Promise(r => setTimeout(r, 200));

			// Step 2: Start the NFC app
			await tryStartApp(commands, 'NFC', '');
			await new Promise(r => setTimeout(r, 800));

			// Step 3: Navigate to selected menu item
			const downPresses = NFC_MENU_POSITIONS[mode] ?? 0;
			for (let i = 0; i < downPresses; i++) {
				await commands.sendButtonPress('DOWN');
				await new Promise(r => setTimeout(r, 150));
			}
			await new Promise(r => setTimeout(r, 100));
			await commands.sendButtonPress('OK');

			// Step 4: Start screen stream
			await new Promise(r => setTimeout(r, 500));
			rpc.onStreamMessage = handleNfcFrame;
			await commands.startScreenStream();

			nfcRunning = true;
			_rawFrameCount = 0;
			nfcFrameCount = 0;
			addLog('info', 'nfc', `${modeLabel} active — watching Flipper screen`);
		} catch (err) {
			addLog('error', 'nfc', `Failed to start NFC ${modeLabel}: ${(err as Error).message}`);
			if (rpc) rpc.onStreamMessage = previousOnStreamMessage;
			nfcMode = 'idle';
		} finally {
			nfcStarting = false;
		}
	}

	async function stopNfcTool(): Promise<void> {
		const rpc = $connectionState.rpc;
		const commands = $connectionState.commands;

		try {
			if (commands) {
				await commands.sendButtonPress('BACK');
				await new Promise(r => setTimeout(r, 300));
				await commands.sendButtonPress('BACK');
				await new Promise(r => setTimeout(r, 300));
				await commands.sendButtonPress('BACK');
				await new Promise(r => setTimeout(r, 300));
				try { await commands.exitApp(); } catch { /* may already be exited */ }
				await commands.stopScreenStream();
			}
		} catch (err) {
			addLog('error', 'nfc', `Stop error: ${(err as Error).message}`);
		}

		if (rpc) {
			rpc.onStreamMessage = previousOnStreamMessage;
		}

		nfcRunning = false;
		nfcMode = 'idle';
		addLog('info', 'nfc', 'NFC tool stopped');
		// Refresh card list in case new cards were saved
		await loadCards();
	}

	function sendNfcInput(key: InputKey): void {
		if (!nfcRunning) return;
		$connectionState.commands?.sendButtonPress(key);
	}

	// Keyboard handler for NFC tools
	const KEY_MAP: Record<string, InputKey> = {
		ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT',
		ArrowRight: 'RIGHT', Enter: 'OK', Escape: 'BACK', Backspace: 'BACK'
	};

	function handleKeydown(event: KeyboardEvent): void {
		if (!nfcRunning || activeTab !== 'tools') return;
		const fk = KEY_MAP[event.key];
		if (fk) {
			event.preventDefault();
			sendNfcInput(fk);
		}
	}

	// =============== CARD FILE MANAGEMENT ===============

	async function scanDirectory(dir: string, results: NfcCard[]): Promise<void> {
		if (!$flipper) return;
		const entries = await $flipper.listDirectory(dir);
		for (const entry of entries) {
			const fullPath = `${dir}/${entry.name}`;
			if (entry.type === 'DIR') {
				if (!entry.name.startsWith('.')) await scanDirectory(fullPath, results);
			} else if (entry.name.endsWith('.nfc')) {
				let parsed: NfcParsed | null = null;
				try {
					const data = await $flipper!.readFile(fullPath);
					parsed = parseNfcFile(new TextDecoder().decode(data));
				} catch { /* show file anyway */ }
				const relativePath = fullPath.replace(NFC_PATH + '/', '');
				results.push({ fileName: relativePath, filePath: fullPath, size: entry.size, parsed });
			}
		}
	}

	async function loadCards(): Promise<void> {
		if (!$flipper) return;
		loading = true;
		error = null;
		addLog('command', 'nfc', `SCAN ${NFC_PATH}`);

		try {
			try { await $flipper.stat(NFC_PATH); } catch { await $flipper.mkdir(NFC_PATH); }

			const loaded: NfcCard[] = [];
			await scanDirectory(NFC_PATH, loaded);

			cards = loaded;
			addLog('response', 'nfc', `${loaded.length} cards found`);
		} catch (err) {
			error = (err as Error).message;
			addLog('error', 'nfc', `Load failed: ${error}`);
		} finally {
			loading = false;
		}
	}

	async function emulateCard(card: NfcCard): Promise<void> {
		if (!$flipper || emulating) return;
		emulating = true;
		addLog('command', 'nfc', `EMULATE ${card.fileName}`);
		try {
			await tryStartApp($flipper, 'NFC', card.filePath);
			addLog('info', 'nfc', `Opened: ${card.fileName}`);
			await new Promise((r) => setTimeout(r, 1500));
			// Navigate to Emulate option (full button press cycle)
			await $flipper!.sendButtonPress('DOWN');
			await new Promise((r) => setTimeout(r, 300));
			await $flipper!.sendButtonPress('OK');
			addLog('info', 'nfc', 'Emulation started');
		} catch (err) {
			addLog('error', 'nfc', `Emulate failed: ${(err as Error).message}`);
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
			addLog('info', 'nfc', 'Emulation stopped');
		} catch (err) {
			addLog('error', 'nfc', `Stop failed: ${(err as Error).message}`);
		}
		emulating = false;
	}

	async function deleteCard(card: NfcCard): Promise<void> {
		if (!$flipper) return;
		if (!confirm(`Delete "${card.fileName}"?`)) return;
		try {
			await $flipper.deleteFile(card.filePath);
			addLog('info', 'nfc', `Deleted ${card.fileName}`);
			if (selectedCard?.filePath === card.filePath) selectedCard = null;
			await loadCards();
		} catch (err) {
			addLog('error', 'nfc', `Delete failed: ${(err as Error).message}`);
		}
	}

	async function downloadCard(card: NfcCard): Promise<void> {
		if (!$flipper) return;
		try {
			const data = await $flipper.readFile(card.filePath);
			const blob = new Blob([data], { type: 'text/plain' });
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url; a.download = card.fileName; a.click();
			URL.revokeObjectURL(url);
			addLog('info', 'nfc', `Downloaded ${card.fileName}`);
		} catch (err) {
			addLog('error', 'nfc', `Download failed: ${(err as Error).message}`);
		}
	}

	async function handleUpload(event: Event): Promise<void> {
		const target = event.target as HTMLInputElement;
		if (!target.files?.length || !$flipper) return;
		const file = target.files[0];
		if (!file.name.endsWith('.nfc')) {
			addLog('error', 'nfc', 'Only .nfc files allowed');
			target.value = ''; return;
		}
		try {
			const data = new Uint8Array(await file.arrayBuffer());
			await $flipper.writeFile(`${NFC_PATH}/${file.name}`, data);
			addLog('info', 'nfc', `Uploaded ${file.name}`);
			await loadCards();
		} catch (err) {
			addLog('error', 'nfc', `Upload failed: ${(err as Error).message}`);
		}
		target.value = '';
	}
</script>

<svelte:window onkeydown={handleKeydown} />
<input type="file" accept=".nfc" bind:this={fileInput} onchange={handleUpload} style="display:none" />

<div class="nfc-manager">
	<!-- Tab bar -->
	<div class="tab-bar">
		<button class="tab-btn" class:tab-active={activeTab === 'cards'} onclick={() => activeTab = 'cards'}>
			SAVED CARDS
		</button>
		<button class="tab-btn" class:tab-active={activeTab === 'tools'} onclick={() => activeTab = 'tools'}>
			NFC TOOLS
		</button>
	</div>

	<!-- ==================== CARDS TAB ==================== -->
	{#if activeTab === 'cards'}
		<div class="toolbar">
			{#if emulating}
				<button class="danger" onclick={stopEmulate}>STOP EMULATE</button>
			{:else}
				<button onclick={() => fileInput.click()} disabled={!$isConnected}>UPLOAD .NFC</button>
				<button onclick={loadCards} disabled={!$isConnected || loading}>REFRESH</button>
			{/if}
		</div>

		<div class="content-area">
			<div class="card-list">
				{#if loading}
					<div class="empty text-dim text-xs">Loading cards<span class="loading-dots"></span></div>
				{:else if error}
					<div class="empty text-danger text-xs">{error}</div>
				{:else if cards.length === 0}
					<div class="empty text-dim text-xs">
						No NFC cards found in {NFC_PATH}<br />
						Use the <strong>NFC TOOLS</strong> tab to read cards, or upload .nfc files
					</div>
				{:else}
					<table>
						<thead>
							<tr>
								<th>NAME</th>
								<th>TYPE</th>
								<th>UID</th>
								<th>SIZE</th>
								<th>ACT</th>
							</tr>
						</thead>
						<tbody>
							{#each cards as card}
								<tr class:selected={selectedCard?.filePath === card.filePath}>
									<td>
										<button class="name-link" onclick={() => selectedCard = selectedCard?.filePath === card.filePath ? null : card}>
											{card.fileName.replace('.nfc', '')}
										</button>
									</td>
									<td class="text-info text-xs">
										{card.parsed ? formatDeviceType(card.parsed.deviceType) : '—'}
									</td>
									<td class="text-xs">
										<span class="text-primary uid-text">
											{card.parsed ? formatUid(card.parsed.uid) : '—'}
										</span>
									</td>
									<td class="text-dim text-xs">{formatBytes(card.size)}</td>
									<td class="actions">
										<button class="act-btn secondary" onclick={() => emulateCard(card)}
											disabled={emulating || !$isConnected} title="Emulate">EMU</button>
										<button class="act-btn" onclick={() => downloadCard(card)} title="Download">DL</button>
										<button class="act-btn danger" onclick={() => deleteCard(card)} title="Delete">DEL</button>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				{/if}
			</div>

			{#if selectedCard?.parsed}
				{@const p = selectedCard.parsed}
				<div class="detail-panel card">
					<div class="detail-header">
						<span class="text-primary text-sm">{selectedCard.fileName}</span>
						<button class="text-xs" onclick={() => { selectedCard = null; }}>X</button>
					</div>

					<div class="detail-grid">
						<div class="detail-row">
							<span class="detail-label">DEVICE TYPE</span>
							<span class="detail-value text-info">{formatDeviceType(p.deviceType)}</span>
						</div>
						<div class="detail-row">
							<span class="detail-label">UID</span>
							<span class="detail-value text-primary">{formatUid(p.uid)}</span>
						</div>
						{#if p.atqa}
							<div class="detail-row">
								<span class="detail-label">ATQA</span>
								<span class="detail-value">{p.atqa}</span>
							</div>
						{/if}
						{#if p.sak}
							<div class="detail-row">
								<span class="detail-label">SAK</span>
								<span class="detail-value">{p.sak}</span>
							</div>
						{/if}
						{#if p.dataFormat}
							<div class="detail-row">
								<span class="detail-label">FORMAT</span>
								<span class="detail-value">{p.dataFormat}</span>
							</div>
						{/if}
						<div class="detail-row">
							<span class="detail-label">DATA</span>
							<span class="detail-value">{getDataSize(p)} {p.pages ? 'pages' : 'blocks'}</span>
						</div>
					</div>

					{#if p.pages || p.blocks}
						<div class="data-dump">
							<span class="detail-label">MEMORY DUMP</span>
							<div class="hex-dump">
								{#each Object.entries(p.pages || p.blocks || {}).slice(0, 32) as [idx, val]}
									<div class="hex-row">
										<span class="hex-addr">{String(idx).padStart(3, '0')}</span>
										<span class="hex-data">{val}</span>
									</div>
								{/each}
								{#if Object.keys(p.pages || p.blocks || {}).length > 32}
									<div class="text-dim text-xs" style="padding: 4px 0;">...+{Object.keys(p.pages || p.blocks || {}).length - 32} more</div>
								{/if}
							</div>
						</div>
					{/if}
				</div>
			{/if}
		</div>

	<!-- ==================== NFC TOOLS TAB ==================== -->
	{:else}
		<div class="tools-section">
			<!-- Mode selector + controls -->
			<div class="tools-controls card">
				<div class="tools-top-row">
					<div class="mode-buttons">
						<button class="mode-btn" class:mode-active={nfcMode === 'read'}
							onclick={() => nfcRunning ? stopNfcTool() : startNfcTool('read')}
							disabled={nfcStarting || (nfcRunning && nfcMode !== 'read') || !$isConnected}>
							{nfcMode === 'read' && nfcRunning ? '■ READ' : '▶ READ'}
						</button>
						<button class="mode-btn" class:mode-active={nfcMode === 'detect_reader'}
							onclick={() => nfcRunning ? stopNfcTool() : startNfcTool('detect_reader')}
							disabled={nfcStarting || (nfcRunning && nfcMode !== 'detect_reader') || !$isConnected}>
							{nfcMode === 'detect_reader' && nfcRunning ? '■ DETECT' : '▶ DETECT READER'}
						</button>
						<button class="mode-btn" class:mode-active={nfcMode === 'saved'}
							onclick={() => nfcRunning ? stopNfcTool() : startNfcTool('saved')}
							disabled={nfcStarting || (nfcRunning && nfcMode !== 'saved') || !$isConnected}>
							{nfcMode === 'saved' && nfcRunning ? '■ SAVED' : '▶ SAVED'}
						</button>
						<button class="mode-btn" class:mode-active={nfcMode === 'extra_actions'}
							onclick={() => nfcRunning ? stopNfcTool() : startNfcTool('extra_actions')}
							disabled={nfcStarting || (nfcRunning && nfcMode !== 'extra_actions') || !$isConnected}>
							{nfcMode === 'extra_actions' && nfcRunning ? '■ EXTRA' : '▶ EXTRA ACTIONS'}
						</button>
					</div>

					{#if nfcRunning}
						<div class="stream-info">
							<span class="text-primary text-xs">{nfcFps} FPS</span>
							<span class="text-dim text-xs">{nfcFrameCount} frames</span>
							<button class="danger" style="font-size: 10px; padding: 2px 8px;" onclick={stopNfcTool}>STOP</button>
						</div>
					{/if}
				</div>

				<!-- Screen + D-Pad area -->
				<div class="screen-dpad-area">
					<div class="screen-container">
						<canvas
							bind:this={nfcCanvas}
							width={SCREEN_WIDTH}
							height={SCREEN_HEIGHT}
							class="nfc-screen-canvas"
						></canvas>
						{#if !nfcRunning && !nfcStarting}
							<div class="screen-overlay">
								<span class="text-dim text-xs">Select a mode to start</span>
							</div>
						{/if}
						{#if nfcStarting}
							<div class="screen-overlay">
								<span class="text-warning text-xs">Starting NFC app<span class="loading-dots"></span></span>
							</div>
						{/if}
					</div>

					<!-- D-Pad -->
					{#if nfcRunning}
						<div class="nfc-dpad">
							<div class="dpad-row">
								<div class="dpad-spacer"></div>
								<button class="dpad-btn" onclick={() => sendNfcInput('UP')}>UP</button>
								<div class="dpad-spacer"></div>
							</div>
							<div class="dpad-row">
								<button class="dpad-btn" onclick={() => sendNfcInput('LEFT')}>LEFT</button>
								<button class="dpad-btn dpad-ok" onclick={() => sendNfcInput('OK')}>OK</button>
								<button class="dpad-btn" onclick={() => sendNfcInput('RIGHT')}>RIGHT</button>
							</div>
							<div class="dpad-row">
								<div class="dpad-spacer"></div>
								<button class="dpad-btn" onclick={() => sendNfcInput('DOWN')}>DOWN</button>
								<div class="dpad-spacer"></div>
							</div>
							<div class="dpad-row dpad-back-row">
								<button class="dpad-btn danger" onclick={() => sendNfcInput('BACK')}>BACK</button>
							</div>
						</div>
						<p class="text-dim text-xs" style="text-align: center; margin-top: 4px;">
							Use arrow keys, Enter (OK) and Esc (Back)
						</p>
					{/if}
				</div>
			</div>

			<!-- NFC Tools help panel -->
			<div class="tools-info card">
				<span class="info-title text-primary text-xs">NFC TOOLS GUIDE</span>
				<div class="info-items">
					<div class="info-item">
						<span class="info-label">READ</span>
						<span class="info-desc text-dim text-xs">Read NFC cards — hold card to Flipper back. After reading, use the D-pad to navigate to <strong>Save</strong> and save the card.</span>
					</div>
					<div class="info-item">
						<span class="info-label">DETECT READER</span>
						<span class="info-desc text-dim text-xs">Detect and emulate NFC reader. Hold Flipper to a reader device to capture its protocol.</span>
					</div>
					<div class="info-item">
						<span class="info-label">SAVED</span>
						<span class="info-desc text-dim text-xs">Browse saved NFC cards on Flipper. Emulate, rename, or delete cards directly.</span>
					</div>
					<div class="info-item">
						<span class="info-label">EXTRA ACTIONS</span>
						<span class="info-desc text-dim text-xs">Additional NFC tools: Read MIFARE Classic with keys, write data to cards, extract keys, and more.</span>
					</div>
				</div>

				{#if nfcRunning && nfcMode === 'read'}
					<div class="read-hint">
						<span class="read-pulse"></span>
						<span class="text-warning text-xs">
							Hold NFC card to Flipper's back side. After reading, press <strong>RIGHT</strong> or navigate to <strong>Save</strong> to save the card.
						</span>
					</div>
				{/if}
			</div>
		</div>
	{/if}
</div>

<style>
	.nfc-manager { display: flex; flex-direction: column; gap: var(--spacing-sm); height: 100%; }

	/* Tab bar */
	.tab-bar { display: flex; gap: 2px; border-bottom: 1px solid var(--color-border); padding-bottom: var(--spacing-xs); }
	.tab-btn {
		padding: var(--spacing-xs) var(--spacing-md);
		font-size: var(--font-size-xs);
		border: 1px solid var(--color-border);
		border-bottom: none;
		border-radius: var(--radius-sm) var(--radius-sm) 0 0;
		background: transparent;
		color: var(--color-text-dim);
		cursor: pointer;
		letter-spacing: 1px;
	}
	.tab-btn.tab-active {
		color: var(--color-primary);
		border-color: var(--color-primary);
		background: rgba(0, 255, 65, 0.05);
	}

	/* Cards tab */
	.toolbar { display: flex; gap: var(--spacing-sm); flex-wrap: wrap; }
	.content-area { display: flex; gap: var(--spacing-md); flex: 1; overflow: hidden; }
	.card-list { flex: 1; overflow-y: auto; }
	.detail-panel { width: 340px; overflow-y: auto; flex-shrink: 0; }

	.detail-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--spacing-md); }
	.detail-grid { display: flex; flex-direction: column; gap: var(--spacing-xs); }
	.detail-row { display: flex; justify-content: space-between; align-items: center; padding: 4px 0; border-bottom: 1px solid rgba(30, 30, 53, 0.5); }
	.detail-label { font-size: 9px; color: var(--color-text-dim); letter-spacing: 1px; text-transform: uppercase; }
	.detail-value { font-size: var(--font-size-sm); color: var(--color-text); }
	.uid-text { font-size: 9px; letter-spacing: 0.5px; }
	.name-link { border: none; text-align: left; padding: 0; cursor: pointer; background: none; font-size: var(--font-size-sm); }
	.name-link:hover { color: var(--color-primary); text-decoration: underline; }
	.act-btn { padding: 2px 6px; font-size: 9px; }
	.actions { display: flex; gap: 4px; }
	.empty { padding: var(--spacing-lg); text-align: center; }
	tr.selected td { background: var(--color-bg-hover); }

	.data-dump { margin-top: var(--spacing-md); }
	.hex-dump { margin-top: var(--spacing-xs); max-height: 300px; overflow-y: auto; }
	.hex-row { display: flex; gap: var(--spacing-sm); font-size: 9px; padding: 1px 0; border-bottom: 1px solid rgba(30, 30, 53, 0.3); }
	.hex-addr { color: var(--color-text-dim); min-width: 30px; }
	.hex-data { color: var(--color-primary); letter-spacing: 0.5px; word-break: break-all; }

	/* Tools tab */
	.tools-section { display: flex; flex-direction: column; gap: var(--spacing-sm); flex: 1; }
	.tools-controls { padding: var(--spacing-sm); }
	.tools-top-row { display: flex; flex-direction: column; gap: var(--spacing-sm); }

	.mode-buttons { display: flex; gap: var(--spacing-xs); flex-wrap: wrap; }
	.mode-btn {
		font-size: 10px; padding: 4px 10px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text-dim);
		cursor: pointer;
		letter-spacing: 0.5px;
	}
	.mode-btn:hover:not(:disabled) { border-color: var(--color-primary); color: var(--color-text); }
	.mode-btn.mode-active {
		border-color: var(--color-primary);
		color: var(--color-primary);
		background: rgba(0, 255, 65, 0.08);
	}
	.mode-btn:disabled { opacity: 0.3; cursor: not-allowed; }

	.stream-info { display: flex; gap: var(--spacing-sm); align-items: center; }

	/* Screen + D-Pad */
	.screen-dpad-area { display: flex; gap: var(--spacing-md); align-items: flex-start; flex-wrap: wrap; margin-top: var(--spacing-sm); }

	.screen-container {
		position: relative;
		border: 2px solid var(--color-border);
		border-radius: var(--radius-sm);
		overflow: hidden;
		background: #0a0a0f;
		box-shadow: 0 0 20px rgba(0, 255, 65, 0.12), inset 0 0 30px rgba(0, 255, 65, 0.03);
	}

	.nfc-screen-canvas {
		display: block;
		width: 512px; height: 256px;
		image-rendering: pixelated;
	}

	.screen-overlay {
		position: absolute; inset: 0;
		display: flex; align-items: center; justify-content: center;
		background: rgba(10, 10, 15, 0.85);
	}

	/* D-Pad */
	.nfc-dpad { display: flex; flex-direction: column; align-items: center; gap: 4px; margin-top: var(--spacing-sm); }
	.dpad-row { display: flex; gap: 4px; }
	.dpad-btn {
		width: 64px; height: 38px;
		font-size: var(--font-size-xs);
		display: flex; align-items: center; justify-content: center;
	}
	.dpad-ok {
		background: var(--color-primary-glow);
		border-color: var(--color-primary);
		font-weight: 700;
	}
	.dpad-spacer { width: 64px; }
	.dpad-back-row { margin-top: var(--spacing-sm); }

	/* Info panel */
	.tools-info { padding: var(--spacing-sm); }
	.info-title { letter-spacing: 1px; display: block; margin-bottom: var(--spacing-sm); }
	.info-items { display: flex; flex-direction: column; gap: var(--spacing-xs); }
	.info-item { display: flex; gap: var(--spacing-sm); align-items: baseline; }
	.info-label { font-size: 9px; color: var(--color-secondary); font-weight: 700; min-width: 100px; letter-spacing: 0.5px; }
	.info-desc { line-height: 1.5; }

	.read-hint {
		display: flex; align-items: center; gap: 8px;
		margin-top: var(--spacing-sm);
		padding: var(--spacing-sm);
		border: 1px solid rgba(255, 170, 0, 0.3);
		border-radius: var(--radius-sm);
		background: rgba(255, 170, 0, 0.05);
	}
	.read-pulse {
		display: inline-block;
		width: 8px; height: 8px;
		border-radius: 50%;
		background: var(--color-warning);
		animation: pulse-glow 1s ease-in-out infinite;
		flex-shrink: 0;
	}
	@keyframes pulse-glow {
		0%, 100% { opacity: 0.4; box-shadow: 0 0 4px rgba(255, 170, 0, 0.2); }
		50% { opacity: 1; box-shadow: 0 0 8px rgba(255, 170, 0, 0.6); }
	}
</style>
