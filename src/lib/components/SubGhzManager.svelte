<script lang="ts">
	import { onMount } from 'svelte';
	import { flipper, isConnected, connectionState } from '$lib/stores/connection';
	import { addLog } from '$lib/stores/history';
	import { formatBytes } from '$lib/utils/bytes';
	import { parseSubFile, formatFrequency, formatPreset, getSignalType, getRawDuration, formatDuration, SUBGHZ_PRESETS } from '$lib/utils/subghz';
	import { renderXbmToImageData, applyOrientation, parseColor, SCREEN_WIDTH, SCREEN_HEIGHT, SCREEN_BYTES } from '$lib/utils/screen';
	import { heatshrinkDecompress } from '$lib/utils/heatshrink';
	import type { SubGhzSignal, SubGhzParsed, InputKey, ScreenColors } from '$lib/types';

	const SUBGHZ_PATH = '/ext/subghz';

	// Tab state
	type TabId = 'signals' | 'analyzer';
	let activeTab = $state<TabId>('signals');

	// Signal list state
	let signals = $state<SubGhzSignal[]>([]);
	let loading = $state(false);
	let error = $state<string | null>(null);
	let selectedSignal = $state<SubGhzSignal | null>(null);
	let transmitting = $state(false);
	let fileInput: HTMLInputElement;

	// Waveform viewer state
	let waveformCanvas: HTMLCanvasElement;
	let waveformZoom = $state(1);
	let waveformOffset = $state(0);
	let isDragging = $state(false);
	let dragStartX = $state(0);
	let dragStartOffset = $state(0);

	// Analyzer state
	type AnalyzerMode = 'frequency_analyzer' | 'read' | 'read_raw' | 'idle';
	let analyzerMode = $state<AnalyzerMode>('idle');
	let analyzerRunning = $state(false);
	let analyzerStarting = $state(false);
	let analyzerCanvas: HTMLCanvasElement;
	let analyzerCtx: CanvasRenderingContext2D | null = $state(null);
	let analyzerFps = $state(0);
	let analyzerFrameCount = $state(0);
	let analyzerFrameTimes: number[] = [];
	let _rawFrameCount = 0; // Plain counter for external callback, synced to $state in interval
	let previousOnStreamMessage: any = null;
	let fpsInterval: ReturnType<typeof setInterval>;
	let selectedAnalyzerFreq = $state<number>(433920000);

	let prevConnected = $state(false);
	$effect(() => {
		if ($isConnected && !prevConnected && $flipper) { loadSignals(); }
		prevConnected = $isConnected;
	});

	onMount(() => {
		fpsInterval = setInterval(() => {
			const now = performance.now();
			analyzerFrameTimes = analyzerFrameTimes.filter(t => now - t < 1000);
			analyzerFps = analyzerFrameTimes.length;
			// Sync plain counter to reactive $state for UI updates
			analyzerFrameCount = _rawFrameCount;
		}, 500);

		return () => {
			clearInterval(fpsInterval);
			if (analyzerRunning) stopAnalyzer();
		};
	});

	// Initialize analyzer canvas context when it becomes available
	$effect(() => {
		if (analyzerCanvas && !analyzerCtx) {
			analyzerCtx = analyzerCanvas.getContext('2d');
		}
	});

	// Derived stats
	let signalStats = $derived.by(() => {
		const total = signals.length;
		const raw = signals.filter((s) => s.parsed && getSignalType(s.parsed) === 'raw').length;
		const protocol = signals.filter((s) => s.parsed && getSignalType(s.parsed) === 'protocol').length;
		const freqMap = new Map<string, number>();
		for (const s of signals) {
			if (s.parsed) {
				const freq = formatFrequency(s.parsed.frequency);
				freqMap.set(freq, (freqMap.get(freq) || 0) + 1);
			}
		}
		const topFreq = [...freqMap.entries()].sort((a, b) => b[1] - a[1])[0];
		return { total, raw, protocol, topFreq: topFreq ? topFreq[0] : '—' };
	});

	// Draw waveform when selected signal, zoom, or offset changes
	$effect(() => {
		const rd = selectedSignal?.parsed?.rawData;
		const z = waveformZoom;
		const o = waveformOffset;
		if (rd && waveformCanvas) {
			requestAnimationFrame(() => drawWaveform(rd));
		}
	});

	// =============== SCREEN STREAM FOR ANALYZER ===============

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

	function handleAnalyzerFrame(msg: any): void {
		if (!msg.guiScreenFrame) return;
		// Get context directly from DOM — $state/bind:this vars may not be accessible in external callbacks
		const cvs = analyzerCanvas || document.querySelector('.analyzer-canvas') as HTMLCanvasElement;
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

		analyzerFrameTimes.push(performance.now());
		_rawFrameCount++;
	}

	async function tryStartApp(commands: any): Promise<void> {
		try {
			await commands.startApp('Sub-GHz', '');
		} catch (err: any) {
			if (err?.message?.includes('SYSTEM_LOCKED') || err?.message?.includes('APP_SYSTEM_LOCKED')) {
				// Another app is running — try to exit it first
				addLog('info', 'subghz', 'System locked — closing existing app...');
				try { await commands.sendButtonPress('BACK'); } catch { /* ignore */ }
				await new Promise(r => setTimeout(r, 300));
				try { await commands.sendButtonPress('BACK'); } catch { /* ignore */ }
				await new Promise(r => setTimeout(r, 300));
				try { await commands.exitApp(); } catch { /* ignore */ }
				await new Promise(r => setTimeout(r, 500));
				// Retry
				await commands.startApp('Sub-GHz', '');
			} else {
				throw err;
			}
		}
	}

	async function startAnalyzer(mode: AnalyzerMode): Promise<void> {
		if (!$flipper || analyzerStarting) return;
		analyzerStarting = true;
		analyzerMode = mode;

		const rpc = $connectionState.rpc;
		const commands = $connectionState.commands;
		if (!rpc || !commands) { analyzerStarting = false; return; }

		addLog('command', 'subghz', `Starting Sub-GHz ${mode.replace('_', ' ').toUpperCase()}`);

		try {
			// Step 1: Stop any existing screen stream first
			previousOnStreamMessage = rpc.onStreamMessage;
			try { await commands.stopScreenStream(); } catch { /* ignore */ }
			await new Promise(r => setTimeout(r, 200));

			// Step 2: Start the Sub-GHz app FIRST (with retry on SYSTEM_LOCKED)
			// Must happen before screen stream — Flipper may reset stream when app starts
			await tryStartApp(commands);
			await new Promise(r => setTimeout(r, 800));

			// Step 3: Navigate to the selected mode via D-pad
			// Momentum firmware Sub-GHz main menu (Read selected by default):
			// 0: Read, 1: Read RAW, 2: Saved, 3: Add Manually, 4: Add Manually [Advanced], 5: Frequency Analyzer, 6: Radio Settings
			if (mode === 'frequency_analyzer') {
				// DOWN x5 → OK to reach Frequency Analyzer
				for (let i = 0; i < 5; i++) {
					await commands.sendButtonPress('DOWN');
					await new Promise(r => setTimeout(r, 150));
				}
				await new Promise(r => setTimeout(r, 100));
				await commands.sendButtonPress('OK');
			} else if (mode === 'read') {
				// Read is first item, just press OK
				await commands.sendButtonPress('OK');
			} else if (mode === 'read_raw') {
				// DOWN x1 → OK for Read RAW
				await commands.sendButtonPress('DOWN');
				await new Promise(r => setTimeout(r, 150));
				await commands.sendButtonPress('OK');
			}

			// Step 4: Wait for navigation to complete, then start screen stream LAST
			// Starting stream after app is running ensures Flipper doesn't reset it
			await new Promise(r => setTimeout(r, 500));
			rpc.onStreamMessage = handleAnalyzerFrame;
			await commands.startScreenStream();

			analyzerRunning = true;
			_rawFrameCount = 0;
			analyzerFrameCount = 0;
			addLog('info', 'subghz', `${mode.replace('_', ' ').toUpperCase()} active — watching Flipper screen`);
		} catch (err) {
			addLog('error', 'subghz', `Failed to start analyzer: ${(err as Error).message}`);
			// Restore stream handler
			if (rpc) rpc.onStreamMessage = previousOnStreamMessage;
			analyzerMode = 'idle';
		} finally {
			analyzerStarting = false;
		}
	}

	async function stopAnalyzer(): Promise<void> {
		const rpc = $connectionState.rpc;
		const commands = $connectionState.commands;

		try {
			if (commands) {
				// Press BACK a few times to exit any sub-menu, then exit app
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
			addLog('error', 'subghz', `Stop error: ${(err as Error).message}`);
		}

		if (rpc) {
			rpc.onStreamMessage = previousOnStreamMessage;
		}

		analyzerRunning = false;
		analyzerMode = 'idle';
		addLog('info', 'subghz', 'Analyzer stopped');
	}

	function sendAnalyzerInput(key: InputKey): void {
		if (!analyzerRunning) return;
		$connectionState.commands?.sendButtonPress(key);
	}

	// Keyboard handler for analyzer
	const KEY_MAP: Record<string, InputKey> = {
		ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT',
		ArrowRight: 'RIGHT', Enter: 'OK', Escape: 'BACK', Backspace: 'BACK'
	};

	function handleKeydown(event: KeyboardEvent): void {
		if (!analyzerRunning || activeTab !== 'analyzer') return;
		const fk = KEY_MAP[event.key];
		if (fk) {
			event.preventDefault();
			sendAnalyzerInput(fk);
		}
	}

	// =============== WAVEFORM DRAWING ===============

	function drawWaveform(rawData: number[]): void {
		const canvas = waveformCanvas;
		if (!canvas) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		const dpr = window.devicePixelRatio || 1;
		const rect = canvas.getBoundingClientRect();
		canvas.width = rect.width * dpr;
		canvas.height = rect.height * dpr;
		ctx.scale(dpr, dpr);

		const W = rect.width;
		const H = rect.height;
		const midY = H / 2;

		ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
		ctx.fillRect(0, 0, W, H);

		ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
		ctx.lineWidth = 1;
		for (let y = 0; y < H; y += H / 4) {
			ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
		}
		ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
		ctx.beginPath(); ctx.moveTo(0, midY); ctx.lineTo(W, midY); ctx.stroke();

		const totalDuration = rawData.reduce((s, v) => s + Math.abs(v), 0);
		const visibleDuration = totalDuration / waveformZoom;
		const offsetDuration = waveformOffset * totalDuration;
		const startTime = offsetDuration;
		const endTime = offsetDuration + visibleDuration;

		ctx.beginPath();
		let currentTime = 0;
		let started = false;
		for (let i = 0; i < rawData.length; i++) {
			const val = rawData[i];
			const duration = Math.abs(val);
			const segStart = currentTime;
			const segEnd = currentTime + duration;

			if (segEnd > startTime && segStart < endTime) {
				const drawStart = Math.max(0, (segStart - startTime) / visibleDuration * W);
				const drawEnd = Math.min(W, (segEnd - startTime) / visibleDuration * W);
				const yPos = val > 0 ? midY - H * 0.35 : midY + H * 0.35;
				if (!started) { ctx.moveTo(drawStart, yPos); started = true; }
				else { ctx.lineTo(drawStart, yPos); }
				ctx.lineTo(drawEnd, yPos);
			}
			currentTime = segEnd;
			if (currentTime > endTime) break;
		}
		ctx.strokeStyle = '#00ff41';
		ctx.lineWidth = 1.5;
		ctx.stroke();
		ctx.shadowColor = '#00ff41';
		ctx.shadowBlur = 4;
		ctx.stroke();
		ctx.shadowBlur = 0;

		ctx.fillStyle = 'rgba(0, 255, 65, 0.25)';
		ctx.font = '9px monospace';
		ctx.fillText('HIGH', 4, 12);
		ctx.fillStyle = 'rgba(255, 0, 64, 0.25)';
		ctx.fillText('LOW', 4, H - 4);

		ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
		ctx.font = '9px monospace';
		const timeStep = visibleDuration / 5;
		for (let i = 0; i <= 5; i++) {
			const t = offsetDuration + i * timeStep;
			const label = t < 1000 ? `${Math.round(t)}us` : `${(t / 1000).toFixed(1)}ms`;
			const xPos = (i / 5) * W;
			ctx.fillText(label, Math.min(xPos + 2, W - 40), H - 3);
		}
	}

	function handleWaveformWheel(e: WheelEvent): void {
		e.preventDefault();
		const delta = e.deltaY > 0 ? 0.8 : 1.25;
		const newZoom = Math.max(1, Math.min(200, waveformZoom * delta));
		const rect = waveformCanvas.getBoundingClientRect();
		const mouseX = (e.clientX - rect.left) / rect.width;
		const visibleFraction = 1 / waveformZoom;
		const mouseTime = waveformOffset + mouseX * visibleFraction;
		waveformZoom = newZoom;
		const newVisibleFraction = 1 / newZoom;
		waveformOffset = Math.max(0, Math.min(1 - newVisibleFraction, mouseTime - mouseX * newVisibleFraction));
	}

	function handleWaveformMouseDown(e: MouseEvent): void {
		isDragging = true; dragStartX = e.clientX; dragStartOffset = waveformOffset;
	}
	function handleWaveformMouseMove(e: MouseEvent): void {
		if (!isDragging) return;
		const rect = waveformCanvas.getBoundingClientRect();
		const dx = (e.clientX - dragStartX) / rect.width;
		const visibleFraction = 1 / waveformZoom;
		waveformOffset = Math.max(0, Math.min(1 - visibleFraction, dragStartOffset - dx * visibleFraction));
	}
	function handleWaveformMouseUp(): void { isDragging = false; }
	function resetWaveformZoom(): void { waveformZoom = 1; waveformOffset = 0; }

	// Spectrum band position (300MHz - 1000MHz)
	function freqToPercent(hz: number): number {
		return Math.max(0, Math.min(100, ((hz - 300_000_000) / 700_000_000) * 100));
	}

	// =============== SIGNAL FILE MANAGEMENT ===============

	async function scanDirectory(dir: string, results: SubGhzSignal[]): Promise<void> {
		if (!$flipper) return;
		const entries = await $flipper.listDirectory(dir);
		for (const entry of entries) {
			const fullPath = `${dir}/${entry.name}`;
			if (entry.type === 'DIR') {
				if (!entry.name.startsWith('.')) await scanDirectory(fullPath, results);
			} else if (entry.name.endsWith('.sub')) {
				let parsed: SubGhzParsed | null = null;
				try {
					const data = await $flipper!.readFile(fullPath);
					parsed = parseSubFile(new TextDecoder().decode(data));
				} catch { /* show file anyway */ }
				results.push({ fileName: fullPath.replace(SUBGHZ_PATH + '/', ''), filePath: fullPath, size: entry.size, parsed });
			}
		}
	}

	async function loadSignals(): Promise<void> {
		if (!$flipper) return;
		loading = true; error = null;
		addLog('command', 'subghz', `SCAN ${SUBGHZ_PATH}`);
		try {
			try { await $flipper.stat(SUBGHZ_PATH); } catch { await $flipper.mkdir(SUBGHZ_PATH); }
			const loaded: SubGhzSignal[] = [];
			await scanDirectory(SUBGHZ_PATH, loaded);
			signals = loaded;
			addLog('response', 'subghz', `${loaded.length} signals found`);
		} catch (err) { error = (err as Error).message; addLog('error', 'subghz', `Load failed: ${error}`); }
		finally { loading = false; }
	}

	async function transmitSignal(signal: SubGhzSignal): Promise<void> {
		if (!$flipper || transmitting) return;
		transmitting = true;
		addLog('command', 'subghz', `TRANSMIT ${signal.fileName}`);
		try {
			await $flipper.startApp('Sub-GHz', signal.filePath);
			addLog('info', 'subghz', `Playing: ${signal.fileName}`);
			await new Promise((r) => setTimeout(r, 1500));
			await $flipper!.sendButtonPress('OK');
			addLog('info', 'subghz', `Transmit started`);
		} catch (err) { addLog('error', 'subghz', `Transmit failed: ${(err as Error).message}`); }
		finally { transmitting = false; }
	}

	async function stopTransmit(): Promise<void> {
		if (!$flipper) return;
		try {
			await $flipper.sendButtonPress('BACK');
			await new Promise((r) => setTimeout(r, 300));
			await $flipper.exitApp();
			addLog('info', 'subghz', 'Transmit stopped');
		} catch (err) { addLog('error', 'subghz', `Stop failed: ${(err as Error).message}`); }
		transmitting = false;
	}

	async function deleteSignal(signal: SubGhzSignal): Promise<void> {
		if (!$flipper || !confirm(`Delete "${signal.fileName}"?`)) return;
		try {
			await $flipper.deleteFile(signal.filePath);
			addLog('info', 'subghz', `Deleted ${signal.fileName}`);
			if (selectedSignal?.filePath === signal.filePath) selectedSignal = null;
			await loadSignals();
		} catch (err) { addLog('error', 'subghz', `Delete failed: ${(err as Error).message}`); }
	}

	async function downloadSignal(signal: SubGhzSignal): Promise<void> {
		if (!$flipper) return;
		addLog('command', 'subghz', `DOWNLOAD ${signal.fileName}`);
		try {
			const data = await $flipper.readFile(signal.filePath);
			const blob = new Blob([data], { type: 'text/plain' });
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a'); a.href = url; a.download = signal.fileName; a.click();
			URL.revokeObjectURL(url);
			addLog('info', 'subghz', `Downloaded ${signal.fileName}`);
		} catch (err) { addLog('error', 'subghz', `Download failed: ${(err as Error).message}`); }
	}

	async function handleUpload(event: Event): Promise<void> {
		const target = event.target as HTMLInputElement;
		if (!target.files?.length || !$flipper) return;
		const file = target.files[0];
		if (!file.name.endsWith('.sub')) { addLog('error', 'subghz', 'Only .sub files allowed'); target.value = ''; return; }
		const remotePath = `${SUBGHZ_PATH}/${file.name}`;
		addLog('command', 'subghz', `UPLOAD ${remotePath}`);
		try {
			await $flipper.writeFile(remotePath, new Uint8Array(await file.arrayBuffer()));
			addLog('info', 'subghz', `Uploaded ${file.name}`);
			await loadSignals();
		} catch (err) { addLog('error', 'subghz', `Upload failed: ${(err as Error).message}`); }
		target.value = '';
	}

	function selectSignal(signal: SubGhzSignal): void {
		selectedSignal = selectedSignal?.filePath === signal.filePath ? null : signal;
		waveformZoom = 1; waveformOffset = 0;
	}

	function switchTab(tab: TabId): void {
		if (tab === activeTab) return;
		// Stop analyzer when switching away
		if (activeTab === 'analyzer' && analyzerRunning) {
			stopAnalyzer();
		}
		activeTab = tab;
	}
</script>

<svelte:window onkeydown={handleKeydown} />

<input type="file" accept=".sub" bind:this={fileInput} onchange={handleUpload} style="display:none" />

<div class="subghz-manager">
	<!-- Tab Bar -->
	<div class="tab-bar">
		<button class="tab-btn" class:tab-active={activeTab === 'signals'} onclick={() => switchTab('signals')}>
			SIGNALS
		</button>
		<button class="tab-btn" class:tab-active={activeTab === 'analyzer'} onclick={() => switchTab('analyzer')}>
			LIVE ANALYZER
		</button>
	</div>

	{#if activeTab === 'signals'}
		<!-- =============== SIGNALS TAB =============== -->

		<!-- Spectrum Band -->
		<div class="spectrum-band card">
			<div class="spectrum-header">
				<span class="text-xs text-primary">RF SPECTRUM</span>
				<span class="text-xs text-dim">{signalStats.total} signals</span>
			</div>
			<div class="spectrum-bar">
				<div class="ism-band" style="left: {freqToPercent(300_000_000)}%; width: {freqToPercent(350_000_000) - freqToPercent(300_000_000)}%" title="300-350 MHz"></div>
				<div class="ism-band" style="left: {freqToPercent(430_000_000)}%; width: {freqToPercent(440_000_000) - freqToPercent(430_000_000)}%" title="430-440 MHz ISM"></div>
				<div class="ism-band" style="left: {freqToPercent(863_000_000)}%; width: {freqToPercent(870_000_000) - freqToPercent(863_000_000)}%" title="863-870 MHz EU"></div>
				<div class="ism-band" style="left: {freqToPercent(902_000_000)}%; width: {freqToPercent(928_000_000) - freqToPercent(902_000_000)}%" title="902-928 MHz US ISM"></div>

				{#each signals as signal}
					{#if signal.parsed}
						<button class="signal-marker"
							class:marker-selected={selectedSignal?.filePath === signal.filePath}
							class:marker-raw={signal.parsed.rawData}
							style="left: {freqToPercent(signal.parsed.frequency)}%"
							title="{signal.fileName} ({formatFrequency(signal.parsed.frequency)})"
							onclick={() => selectSignal(signal)}>
						</button>
					{/if}
				{/each}

				{#each SUBGHZ_PRESETS as preset}
					<div class="freq-marker" style="left: {freqToPercent(preset.frequency)}%">
						<span class="freq-line"></span>
						<span class="freq-label">{preset.name}</span>
					</div>
				{/each}
			</div>
			<div class="spectrum-axis">
				<span class="text-xs text-dim">300</span>
				<span class="text-xs text-dim">500</span>
				<span class="text-xs text-dim">700</span>
				<span class="text-xs text-dim">1000 MHz</span>
			</div>
		</div>

		<!-- Stats row -->
		<div class="stats-row">
			<div class="stat-card card">
				<span class="stat-value text-primary">{signalStats.total}</span>
				<span class="stat-label">SIGNALS</span>
			</div>
			<div class="stat-card card">
				<span class="stat-value text-info">{signalStats.protocol}</span>
				<span class="stat-label">PROTOCOL</span>
			</div>
			<div class="stat-card card">
				<span class="stat-value text-warning">{signalStats.raw}</span>
				<span class="stat-label">RAW</span>
			</div>
			<div class="stat-card card">
				<span class="stat-value text-secondary">{signalStats.topFreq}</span>
				<span class="stat-label">TOP FREQ</span>
			</div>
		</div>

		<!-- Toolbar -->
		<div class="toolbar">
			<button onclick={() => fileInput.click()} disabled={!$isConnected}>UPLOAD .SUB</button>
			<button onclick={loadSignals} disabled={!$isConnected || loading}>REFRESH</button>
			{#if transmitting}
				<button class="danger" onclick={stopTransmit}>STOP TX</button>
			{/if}
		</div>

		<!-- Content -->
		<div class="content-area">
			<div class="signal-list">
				{#if loading}
					<div class="empty text-dim text-xs">Loading signals<span class="loading-dots"></span></div>
				{:else if error}
					<div class="empty text-danger text-xs">{error}</div>
				{:else if signals.length === 0}
					<div class="empty text-dim text-xs">No signals found in {SUBGHZ_PATH}<br />Record signals with your Flipper or upload .sub files</div>
				{:else}
					<table>
						<thead><tr><th>NAME</th><th>FREQ</th><th>TYPE</th><th>SIZE</th><th>ACT</th></tr></thead>
						<tbody>
							{#each signals as signal}
								<tr class:selected={selectedSignal?.filePath === signal.filePath}>
									<td><button class="name-link" onclick={() => selectSignal(signal)}>{signal.fileName.replace('.sub', '')}</button></td>
									<td class="text-secondary text-xs">{signal.parsed ? formatFrequency(signal.parsed.frequency) : '—'}</td>
									<td class="text-xs">
										{#if signal.parsed}
											{#if getSignalType(signal.parsed) === 'protocol'}
												<span class="text-info">{signal.parsed.protocol}</span>
											{:else}<span class="text-warning">RAW</span>{/if}
										{:else}<span class="text-dim">—</span>{/if}
									</td>
									<td class="text-dim text-xs">{formatBytes(signal.size)}</td>
									<td class="actions">
										<button class="act-btn filled" onclick={() => transmitSignal(signal)} disabled={transmitting || !$isConnected} title="Transmit">TX</button>
										<button class="act-btn" onclick={() => downloadSignal(signal)} title="Download">DL</button>
										<button class="act-btn danger" onclick={() => deleteSignal(signal)} title="Delete">DEL</button>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				{/if}
			</div>

			{#if selectedSignal}
				<div class="detail-panel">
					<div class="detail-card card">
						<div class="detail-header">
							<span class="text-primary text-sm">{selectedSignal.fileName}</span>
							<button class="text-xs" onclick={() => { selectedSignal = null; }}>X</button>
						</div>
						{#if selectedSignal.parsed}
							{@const p = selectedSignal.parsed}
							<div class="detail-grid">
								<div class="detail-row"><span class="detail-label">FREQUENCY</span><span class="detail-value text-secondary">{formatFrequency(p.frequency)}</span></div>
								<div class="detail-row"><span class="detail-label">PRESET</span><span class="detail-value">{formatPreset(p.preset)}</span></div>
								{#if p.protocol}<div class="detail-row"><span class="detail-label">PROTOCOL</span><span class="detail-value text-info">{p.protocol}</span></div>{/if}
								{#if p.bitLength}<div class="detail-row"><span class="detail-label">BIT LENGTH</span><span class="detail-value">{p.bitLength}</span></div>{/if}
								{#if p.key}<div class="detail-row"><span class="detail-label">KEY</span><span class="detail-value text-primary key-value">{p.key}</span></div>{/if}
								{#if p.te}<div class="detail-row"><span class="detail-label">TE</span><span class="detail-value">{p.te} µs</span></div>{/if}
								{#if p.rawData}
									<div class="detail-row"><span class="detail-label">RAW SAMPLES</span><span class="detail-value">{p.rawData.length}</span></div>
									<div class="detail-row"><span class="detail-label">DURATION</span><span class="detail-value">{formatDuration(getRawDuration(p.rawData))}</span></div>
								{/if}
							</div>

							{#if p.rawData && p.rawData.length > 0}
								<div class="waveform-section">
									<div class="waveform-header">
										<span class="detail-label">WAVEFORM</span>
										<div class="waveform-controls">
											<span class="text-xs text-dim">{waveformZoom.toFixed(1)}x</span>
											<button class="zoom-btn" onclick={() => { waveformZoom = Math.min(200, waveformZoom * 1.5); }}>+</button>
											<button class="zoom-btn" onclick={() => { waveformZoom = Math.max(1, waveformZoom / 1.5); }}>-</button>
											<button class="zoom-btn" onclick={resetWaveformZoom}>R</button>
										</div>
									</div>
									<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
									<canvas class="waveform-canvas" bind:this={waveformCanvas}
										onwheel={handleWaveformWheel}
										onmousedown={handleWaveformMouseDown}
										onmousemove={handleWaveformMouseMove}
										onmouseup={handleWaveformMouseUp}
										onmouseleave={handleWaveformMouseUp}></canvas>
									<div class="waveform-hint text-xs text-dim">Scroll to zoom / Drag to pan</div>
								</div>
							{/if}
						{:else}
							<p class="text-dim text-xs">Could not parse signal file</p>
						{/if}
					</div>
				</div>
			{/if}
		</div>

	{:else if activeTab === 'analyzer'}
		<!-- =============== ANALYZER TAB =============== -->

		<div class="analyzer-section">
			<!-- Mode selector + controls -->
			<div class="analyzer-controls card">
				<div class="analyzer-top-row">
					<div class="mode-buttons">
						<button class="mode-btn" class:mode-active={analyzerMode === 'frequency_analyzer'}
							onclick={() => !analyzerRunning && startAnalyzer('frequency_analyzer')}
							disabled={analyzerRunning || !$isConnected || analyzerStarting}>
							FREQ ANALYZER
						</button>
						<button class="mode-btn" class:mode-active={analyzerMode === 'read'}
							onclick={() => !analyzerRunning && startAnalyzer('read')}
							disabled={analyzerRunning || !$isConnected || analyzerStarting}>
							READ
						</button>
						<button class="mode-btn" class:mode-active={analyzerMode === 'read_raw'}
							onclick={() => !analyzerRunning && startAnalyzer('read_raw')}
							disabled={analyzerRunning || !$isConnected || analyzerStarting}>
							READ RAW
						</button>
					</div>
					<div class="analyzer-status-row">
						{#if analyzerRunning}
							<span class="status-dot active"></span>
							<span class="text-xs text-primary">{analyzerMode.replace('_', ' ').toUpperCase()}</span>
							<span class="text-xs text-dim">{analyzerFps} FPS | #{analyzerFrameCount}</span>
							<button class="danger" onclick={stopAnalyzer}>STOP</button>
						{:else if analyzerStarting}
							<span class="status-dot connecting"></span>
							<span class="text-xs text-secondary">STARTING<span class="loading-dots"></span></span>
						{:else}
							<span class="status-dot idle"></span>
							<span class="text-xs text-dim">Select a mode to start</span>
						{/if}
					</div>
				</div>
			</div>

			<!-- Main analyzer area: Screen + D-pad -->
			<div class="analyzer-main">
				<div class="analyzer-screen-section">
					<div class="analyzer-screen-header">
						<span class="text-xs text-primary">FLIPPER SCREEN</span>
						{#if analyzerRunning}
							<span class="live-badge">LIVE</span>
						{/if}
					</div>
					<div class="analyzer-screen-container" class:screen-active={analyzerRunning}>
						<canvas
							bind:this={analyzerCanvas}
							width={SCREEN_WIDTH}
							height={SCREEN_HEIGHT}
							class="analyzer-canvas"
						></canvas>
						{#if !analyzerRunning && !analyzerStarting}
							<div class="screen-overlay">
								<p class="text-dim text-xs">Start an analyzer mode to see live Flipper screen</p>
							</div>
						{/if}
					</div>

					<!-- D-Pad -->
					{#if analyzerRunning}
						<div class="analyzer-dpad">
							<div class="dpad-row">
								<div class="dpad-spacer"></div>
								<button class="dpad-btn" onclick={() => sendAnalyzerInput('UP')}>UP</button>
								<div class="dpad-spacer"></div>
							</div>
							<div class="dpad-row">
								<button class="dpad-btn" onclick={() => sendAnalyzerInput('LEFT')}>LEFT</button>
								<button class="dpad-btn dpad-ok" onclick={() => sendAnalyzerInput('OK')}>OK</button>
								<button class="dpad-btn" onclick={() => sendAnalyzerInput('RIGHT')}>RIGHT</button>
							</div>
							<div class="dpad-row">
								<div class="dpad-spacer"></div>
								<button class="dpad-btn" onclick={() => sendAnalyzerInput('DOWN')}>DOWN</button>
								<div class="dpad-spacer"></div>
							</div>
							<div class="dpad-row dpad-back-row">
								<button class="dpad-btn danger" onclick={() => sendAnalyzerInput('BACK')}>BACK</button>
							</div>
						</div>
						<p class="text-dim text-xs" style="text-align: center; margin-top: 4px;">
							Keyboard: Arrow keys + Enter (OK) + Esc (BACK)
						</p>
					{/if}
				</div>

				<!-- Info panel -->
				<div class="analyzer-info">
					<div class="info-card card">
						<h3 class="text-xs text-primary" style="letter-spacing: 1px; margin-bottom: 8px;">HOW IT WORKS</h3>
						<div class="info-item">
							<span class="info-icon">1</span>
							<div>
								<p class="text-xs"><strong class="text-primary">FREQ ANALYZER</strong></p>
								<p class="text-xs text-dim">Scans all supported bands and shows real-time frequency detection. If the antenna is working, you'll see frequencies change when signals are detected nearby.</p>
							</div>
						</div>
						<div class="info-item">
							<span class="info-icon">2</span>
							<div>
								<p class="text-xs"><strong class="text-primary">READ</strong></p>
								<p class="text-xs text-dim">Listens on the configured frequency for known protocols (Princeton, Nice, CAME, etc.). Decoded signals are saved to SD card.</p>
							</div>
						</div>
						<div class="info-item">
							<span class="info-icon">3</span>
							<div>
								<p class="text-xs"><strong class="text-primary">READ RAW</strong></p>
								<p class="text-xs text-dim">Records raw signal data on the configured frequency. Useful for unknown protocols or signals that can't be decoded.</p>
							</div>
						</div>
					</div>

					<div class="info-card card">
						<h3 class="text-xs text-secondary" style="letter-spacing: 1px; margin-bottom: 8px;">ANTENNA CHECK</h3>
						<div class="check-list">
							<div class="check-item">
								<span class="check-icon">1</span>
								<p class="text-xs text-dim">Click <strong>FREQ ANALYZER</strong> to start</p>
							</div>
							<div class="check-item">
								<span class="check-icon">2</span>
								<p class="text-xs text-dim">The Flipper screen shows detected frequency + RSSI bar</p>
							</div>
							<div class="check-item">
								<span class="check-icon">3</span>
								<p class="text-xs text-dim">Press a car remote, garage door, or any RF device near the Flipper</p>
							</div>
							<div class="check-item">
								<span class="check-icon">4</span>
								<p class="text-xs text-dim">If the antenna works, you'll see the frequency jump and the RSSI indicator move</p>
							</div>
							<div class="check-item">
								<span class="check-icon text-danger">!</span>
								<p class="text-xs text-dim">If nothing happens with a known working transmitter close by, check your antenna connection</p>
							</div>
						</div>
					</div>

					<div class="info-card card">
						<h3 class="text-xs text-warning" style="letter-spacing: 1px; margin-bottom: 8px;">COMMON FREQUENCIES</h3>
						<div class="freq-list">
							{#each SUBGHZ_PRESETS as preset}
								<div class="freq-list-item">
									<span class="text-xs text-primary">{preset.name}</span>
									<span class="text-xs text-dim">{preset.label}</span>
								</div>
							{/each}
						</div>
					</div>
				</div>
			</div>
		</div>
	{/if}
</div>

<style>
	.subghz-manager { display: flex; flex-direction: column; gap: var(--spacing-sm); height: 100%; }

	/* Tab Bar */
	.tab-bar {
		display: flex; gap: 2px;
		background: rgba(0, 0, 0, 0.3);
		border-radius: var(--radius-sm);
		padding: 2px;
		border: 1px solid var(--color-border);
	}
	.tab-btn {
		flex: 1; padding: 8px 16px;
		font-size: var(--font-size-xs); font-weight: 600;
		letter-spacing: 2px; text-transform: uppercase;
		background: transparent; border: 1px solid transparent;
		color: var(--color-text-dim); cursor: pointer;
		border-radius: var(--radius-sm);
		transition: all 0.15s;
	}
	.tab-btn:hover { color: var(--color-text); background: rgba(255, 255, 255, 0.03); }
	.tab-btn.tab-active {
		background: rgba(0, 255, 65, 0.06);
		border-color: var(--color-primary);
		color: var(--color-primary);
		box-shadow: 0 0 8px rgba(0, 255, 65, 0.1);
	}

	/* Spectrum Band */
	.spectrum-band { padding: var(--spacing-sm); }
	.spectrum-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--spacing-xs); }
	.spectrum-bar {
		position: relative; height: 48px;
		background: rgba(0, 0, 0, 0.3); border-radius: var(--radius-sm);
		overflow: visible; border: 1px solid var(--color-border);
	}
	.ism-band {
		position: absolute; top: 0; bottom: 0;
		background: rgba(0, 255, 65, 0.04);
		border-left: 1px solid rgba(0, 255, 65, 0.1); border-right: 1px solid rgba(0, 255, 65, 0.1);
	}
	.signal-marker {
		position: absolute; top: 4px; width: 8px; height: 32px;
		background: var(--color-primary); border: none; border-radius: 2px;
		transform: translateX(-50%); opacity: 0.7; cursor: pointer;
		transition: opacity 0.15s, transform 0.15s; padding: 0;
	}
	.signal-marker:hover { opacity: 1; transform: translateX(-50%) scaleY(1.15); }
	.signal-marker.marker-selected { opacity: 1; background: var(--color-secondary); box-shadow: 0 0 8px var(--color-secondary); }
	.signal-marker.marker-raw { background: var(--color-warning); }
	.signal-marker.marker-raw.marker-selected { background: var(--color-secondary); }
	.freq-marker {
		position: absolute; top: 0; bottom: -18px;
		display: flex; flex-direction: column; align-items: center;
		transform: translateX(-50%); pointer-events: none;
	}
	.freq-line { width: 1px; flex: 1; background: rgba(255, 255, 255, 0.1); }
	.freq-label { font-size: 8px; color: var(--color-text-dim); white-space: nowrap; margin-top: 2px; }
	.spectrum-axis { display: flex; justify-content: space-between; padding-top: 20px; }

	/* Stats */
	.stats-row { display: flex; gap: var(--spacing-sm); }
	.stat-card { flex: 1; display: flex; flex-direction: column; align-items: center; padding: var(--spacing-xs) var(--spacing-sm); }
	.stat-value { font-size: var(--font-size-lg); font-weight: 700; line-height: 1.2; }
	.stat-label { font-size: 8px; color: var(--color-text-dim); letter-spacing: 1px; text-transform: uppercase; }

	.toolbar { display: flex; gap: var(--spacing-sm); flex-wrap: wrap; }

	.content-area { display: flex; gap: var(--spacing-md); flex: 1; overflow: hidden; min-height: 0; }
	.signal-list { flex: 1; overflow-y: auto; }
	.detail-panel { width: 360px; overflow-y: auto; flex-shrink: 0; }
	.detail-card { height: fit-content; }
	.detail-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--spacing-sm); }
	.detail-grid { display: flex; flex-direction: column; gap: var(--spacing-xs); }
	.detail-row { display: flex; justify-content: space-between; align-items: center; padding: 3px 0; border-bottom: 1px solid rgba(30, 30, 53, 0.5); }
	.detail-label { font-size: 9px; color: var(--color-text-dim); letter-spacing: 1px; text-transform: uppercase; }
	.detail-value { font-size: var(--font-size-sm); color: var(--color-text); }
	.key-value { font-size: 10px; word-break: break-all; }

	.name-link { border: none; text-align: left; padding: 0; cursor: pointer; background: none; font-size: var(--font-size-sm); color: var(--color-text); font-family: var(--font-mono); }
	.name-link:hover { color: var(--color-primary); text-decoration: underline; }
	.act-btn { padding: 2px 6px; font-size: 9px; }
	.actions { display: flex; gap: 4px; }
	.empty { padding: var(--spacing-lg); text-align: center; }
	tr.selected td { background: var(--color-bg-hover); }

	/* Waveform Viewer */
	.waveform-section { margin-top: var(--spacing-md); }
	.waveform-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--spacing-xs); }
	.waveform-controls { display: flex; gap: 4px; align-items: center; }
	.zoom-btn {
		width: 22px; height: 22px; font-size: 11px; font-weight: 700;
		padding: 0; display: flex; align-items: center; justify-content: center;
		border: 1px solid var(--color-border); border-radius: var(--radius-sm);
		background: transparent; color: var(--color-text); cursor: pointer;
	}
	.zoom-btn:hover { border-color: var(--color-primary); color: var(--color-primary); }
	.waveform-canvas {
		width: 100%; height: 120px;
		border: 1px solid var(--color-border); border-radius: var(--radius-sm);
		cursor: grab; display: block;
	}
	.waveform-canvas:active { cursor: grabbing; }
	.waveform-hint { text-align: center; margin-top: 2px; }

	/* =============== ANALYZER TAB =============== */
	.analyzer-section { display: flex; flex-direction: column; gap: var(--spacing-sm); flex: 1; }

	.analyzer-controls { padding: var(--spacing-sm); }
	.analyzer-top-row { display: flex; flex-direction: column; gap: var(--spacing-sm); }
	.mode-buttons { display: flex; gap: var(--spacing-xs); }
	.mode-btn {
		padding: 8px 14px; font-size: 10px; font-weight: 600;
		letter-spacing: 1px; border-radius: var(--radius-sm);
		border: 1px solid var(--color-border);
		background: transparent; color: var(--color-text-dim);
		cursor: pointer; transition: all 0.15s;
	}
	.mode-btn:hover:not(:disabled) { border-color: var(--color-primary); color: var(--color-primary); }
	.mode-btn:disabled { opacity: 0.4; cursor: not-allowed; }
	.mode-btn.mode-active {
		background: rgba(0, 255, 65, 0.08);
		border-color: var(--color-primary);
		color: var(--color-primary);
		box-shadow: 0 0 6px rgba(0, 255, 65, 0.15);
	}

	.analyzer-status-row {
		display: flex; align-items: center; gap: var(--spacing-sm);
	}

	.status-dot {
		width: 8px; height: 8px; border-radius: 50%;
		flex-shrink: 0;
	}
	.status-dot.active {
		background: var(--color-primary);
		box-shadow: 0 0 8px var(--color-primary);
		animation: pulse-dot 1.5s infinite;
	}
	.status-dot.connecting {
		background: var(--color-secondary);
		animation: pulse-dot 0.6s infinite;
	}
	.status-dot.idle { background: var(--color-text-dim); opacity: 0.5; }

	@keyframes pulse-dot {
		0%, 100% { opacity: 1; }
		50% { opacity: 0.4; }
	}

	.analyzer-main { display: flex; gap: var(--spacing-md); flex: 1; overflow: hidden; }

	.analyzer-screen-section {
		display: flex; flex-direction: column; align-items: center;
		gap: var(--spacing-sm); flex-shrink: 0;
	}
	.analyzer-screen-header {
		display: flex; align-items: center; gap: var(--spacing-sm);
		width: 100%; justify-content: space-between;
	}
	.live-badge {
		font-size: 9px; font-weight: 700; letter-spacing: 2px;
		padding: 2px 8px; border-radius: var(--radius-sm);
		background: rgba(255, 0, 64, 0.15);
		color: #ff0040; border: 1px solid rgba(255, 0, 64, 0.3);
		animation: pulse-dot 1.5s infinite;
	}

	.analyzer-screen-container {
		position: relative;
		background: #000;
		padding: var(--spacing-sm);
		border-radius: var(--radius-md);
		border: 2px solid var(--color-border);
		transition: border-color 0.3s, box-shadow 0.3s;
	}
	.analyzer-screen-container.screen-active {
		border-color: var(--color-primary);
		box-shadow: 0 0 20px rgba(0, 255, 65, 0.12), inset 0 0 30px rgba(0, 255, 65, 0.03);
	}

	.analyzer-canvas {
		display: block;
		width: 512px; height: 256px;
		image-rendering: pixelated;
		image-rendering: crisp-edges;
	}

	.screen-overlay {
		position: absolute; inset: 0;
		display: flex; align-items: center; justify-content: center;
		background: rgba(0, 0, 0, 0.6);
		border-radius: var(--radius-md);
	}

	/* D-Pad */
	.analyzer-dpad { display: flex; flex-direction: column; align-items: center; gap: 4px; margin-top: var(--spacing-sm); }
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
	.analyzer-info { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: var(--spacing-sm); }
	.info-card { padding: var(--spacing-sm); }
	.info-item {
		display: flex; gap: var(--spacing-sm); align-items: flex-start;
		padding: 6px 0;
		border-bottom: 1px solid rgba(255, 255, 255, 0.04);
	}
	.info-item:last-child { border-bottom: none; }
	.info-icon {
		width: 20px; height: 20px; flex-shrink: 0;
		display: flex; align-items: center; justify-content: center;
		font-size: 10px; font-weight: 700;
		border-radius: 50%; border: 1px solid var(--color-border);
		color: var(--color-primary);
	}

	.check-list { display: flex; flex-direction: column; gap: 6px; }
	.check-item { display: flex; gap: var(--spacing-sm); align-items: flex-start; }
	.check-icon {
		width: 18px; height: 18px; flex-shrink: 0;
		display: flex; align-items: center; justify-content: center;
		font-size: 9px; font-weight: 700;
		border-radius: 50%; border: 1px solid var(--color-border);
		color: var(--color-secondary);
	}

	.freq-list { display: flex; flex-direction: column; gap: 4px; }
	.freq-list-item {
		display: flex; justify-content: space-between; align-items: center;
		padding: 4px 0;
		border-bottom: 1px solid rgba(255, 255, 255, 0.03);
	}
	.freq-list-item:last-child { border-bottom: none; }
</style>
