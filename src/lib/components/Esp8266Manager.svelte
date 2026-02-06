<script lang="ts">
	import { onMount } from 'svelte';
	import { flipper, isConnected, connectionState } from '$lib/stores/connection';
	import { addLog } from '$lib/stores/history';
	import { activeUartModule } from '$lib/stores/modules';
	import { renderXbmToImageData, applyOrientation, parseColor, SCREEN_WIDTH, SCREEN_HEIGHT, SCREEN_BYTES } from '$lib/utils/screen';
	import { heatshrinkDecompress } from '$lib/utils/heatshrink';
	import { get } from 'svelte/store';
	import type { InputKey, ScreenColors } from '$lib/types';

	// Flipper apps that work with ESP8266 boards
	const ESP8266_APPS = [
		{ id: 'deauther_v2', label: 'Deauther V2', appName: '/ext/apps/GPIO/ESP/esp8266_wifi_deauther_v2.fap', appArgs: '', description: 'ESP8266 WiFi Deauther V2 — scan, deauth, beacon, probe' },
		{ id: 'deauther', label: 'Deauther', appName: '/ext/apps/GPIO/ESP/esp8266_deauther.fap', appArgs: '', description: 'ESP8266 Deauther (legacy)' },
		{ id: 'ifttt', label: 'IFTTT Button', appName: '/ext/apps/GPIO/ESP/esp8266_ifttt_virtual_button.fap', appArgs: '', description: 'ESP8266 IFTTT Virtual Button' },
	];

	// =============== DEAUTHER V2 QUICK COMMANDS ===============
	// Deauther V2 Flipper app menu (mapped from real device):
	//  0: View Log from    start
	//  1: Help
	//  2: Stop
	//  3: Scan             All / APs / Stations
	//  4: Select           All / APs / Stations
	//  5: Deselect         All / APs / Stations
	//  6: Show             SSIDs
	//  7: Attack           deauth / beacon / probe
	//  8: Settings         Get
	//  9: Sysinfo
	// 10: Reboot
	// (11 items total, menu wraps around)

	interface QuickCmd {
		label: string;
		description: string;
		/** Menu row (0-based from top) */
		row: number;
		/** Number of RIGHT presses from default sub-option (0 = keep default) */
		rightPresses: number;
		category: 'scan' | 'attack' | 'utility';
	}

	const DEAUTHER_QUICK_CMDS: QuickCmd[] = [
		// Scan
		{ label: 'Scan All',       description: 'Scan APs + Stations',      row: 3,  rightPresses: 0, category: 'scan' },
		{ label: 'Scan APs',       description: 'Scan access points only',   row: 3,  rightPresses: 1, category: 'scan' },
		{ label: 'Scan Stations',  description: 'Scan connected stations',   row: 3,  rightPresses: 2, category: 'scan' },
		{ label: 'Select All',     description: 'Select all targets',        row: 4,  rightPresses: 0, category: 'scan' },
		{ label: 'Deselect All',   description: 'Deselect all targets',      row: 5,  rightPresses: 0, category: 'scan' },
		{ label: 'Show SSIDs',     description: 'Show scanned SSIDs',        row: 6,  rightPresses: 0, category: 'scan' },
		// Attack
		{ label: 'Deauth',         description: 'Deauthentication attack',   row: 7,  rightPresses: 0, category: 'attack' },
		{ label: 'Beacon Spam',    description: 'Beacon flood attack',       row: 7,  rightPresses: 1, category: 'attack' },
		{ label: 'Probe Flood',    description: 'Probe request flood',       row: 7,  rightPresses: 2, category: 'attack' },
		{ label: 'Stop',           description: 'Stop current operation',    row: 2,  rightPresses: 0, category: 'attack' },
		// Utility
		{ label: 'View Log',       description: 'View Deauther log',         row: 0,  rightPresses: 0, category: 'utility' },
		{ label: 'Help',           description: 'Show help info',            row: 1,  rightPresses: 0, category: 'utility' },
		{ label: 'Settings',       description: 'Get/set settings',          row: 8,  rightPresses: 0, category: 'utility' },
		{ label: 'Sysinfo',        description: 'System information',        row: 9,  rightPresses: 0, category: 'utility' },
		{ label: 'Reboot',         description: 'Reboot ESP8266',            row: 10, rightPresses: 0, category: 'utility' },
	];

	const QUICK_CMD_CATEGORIES = [
		{ id: 'scan' as const, label: 'Scan' },
		{ id: 'attack' as const, label: 'Attack' },
		{ id: 'utility' as const, label: 'Utility' },
	];

	let quickCmdCategory = $state<QuickCmd['category']>('scan');
	let quickCmdRunning = $state(false);

	/**
	 * Navigate Deauther menu and execute a command.
	 * Strategy: restart the app to reset cursor to position 0,
	 * then DOWN to target row, RIGHT to sub-option, OK to execute.
	 */
	async function executeQuickCmd(cmd: QuickCmd): Promise<void> {
		if (!screenRunning || quickCmdRunning) return;
		const rpc = $connectionState.rpc;
		const commands = $connectionState.commands;
		if (!commands || !rpc) return;

		const currentApp = ESP8266_APPS.find(a => a.id === activeAppId);
		if (!currentApp) return;

		quickCmdRunning = true;
		addLog('command', 'esp8266', `Quick: ${cmd.label}`);

		try {
			const D = 120; // delay between presses

			// Step 1: Stop screen stream, exit app, restart fresh
			try { await commands.stopScreenStream(); } catch { /* ignore */ }
			await new Promise(r => setTimeout(r, 100));

			// Exit current app
			for (let i = 0; i < 3; i++) {
				try { await commands.sendButtonPress('BACK'); } catch { break; }
				await new Promise(r => setTimeout(r, 150));
			}
			try { await commands.exitApp(); } catch { /* ignore */ }
			await new Promise(r => setTimeout(r, 400));

			// Restart app — cursor resets to position 0
			await commands.startApp(currentApp.appName, currentApp.appArgs);
			await new Promise(r => setTimeout(r, 800));

			// Restart screen stream
			rpc.onStreamMessage = handleScreenFrame;
			await commands.startScreenStream();
			await new Promise(r => setTimeout(r, 300));

			// Step 2: Navigate DOWN to target row (from position 0)
			for (let i = 0; i < cmd.row; i++) {
				await commands.sendButtonPress('DOWN');
				await new Promise(r => setTimeout(r, D));
			}
			await new Promise(r => setTimeout(r, 100));

			// Step 3: Select sub-option with RIGHT
			for (let i = 0; i < cmd.rightPresses; i++) {
				await commands.sendButtonPress('RIGHT');
				await new Promise(r => setTimeout(r, D));
			}
			await new Promise(r => setTimeout(r, 100));

			// Step 4: Execute
			await commands.sendButtonPress('OK');

			addLog('info', 'esp8266', `${cmd.label} executed`);
		} catch (err) {
			addLog('error', 'esp8266', `Quick cmd failed: ${(err as Error).message}`);
		} finally {
			quickCmdRunning = false;
		}
	}

	// Screen stream state
	let screenRunning = $state(false);
	let screenStarting = $state(false);
	let screenCanvas: HTMLCanvasElement;
	let screenCtx: CanvasRenderingContext2D | null = $state(null);
	let screenFps = $state(0);
	let screenFrameCount = $state(0);
	let screenFrameTimes: number[] = [];
	let _rawFrameCount = 0;
	let previousOnStreamMessage: any = null;
	let fpsInterval: ReturnType<typeof setInterval>;
	let activeAppId = $state<string | null>(null);

	// Initialize canvas context
	$effect(() => {
		if (screenCanvas && !screenCtx) {
			screenCtx = screenCanvas.getContext('2d');
		}
	});

	onMount(() => {
		fpsInterval = setInterval(() => {
			const now = performance.now();
			screenFrameTimes = screenFrameTimes.filter(t => now - t < 1000);
			screenFps = screenFrameTimes.length;
			screenFrameCount = _rawFrameCount;
		}, 500);

		return () => {
			clearInterval(fpsInterval);
			if (screenRunning) stopScreenApp();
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
			} catch { /* ignore */ }
		}
		return rawData;
	}

	function handleScreenFrame(msg: any): void {
		if (!msg.guiScreenFrame) return;
		const cvs = screenCanvas || document.querySelector('.esp8266-screen-canvas') as HTMLCanvasElement;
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

		screenFrameTimes.push(performance.now());
		_rawFrameCount++;
	}

	/** Start app with SYSTEM_LOCKED retry */
	async function tryStartApp(commands: any, appName: string, args: string): Promise<void> {
		for (let attempt = 0; attempt < 3; attempt++) {
			try {
				await commands.startApp(appName, args);
				return;
			} catch (err: any) {
				if (err?.message?.includes('SYSTEM_LOCKED') || err?.message?.includes('APP_SYSTEM_LOCKED')) {
					addLog('info', 'esp8266', 'System locked — closing existing app...');
					for (let i = 0; i < 3; i++) {
						try { await commands.sendButtonPress('BACK'); } catch { /* ignore */ }
						await new Promise(r => setTimeout(r, 200));
					}
					try {
						await commands.sendInput('BACK', 'PRESS');
						await new Promise(r => setTimeout(r, 800));
						await commands.sendInput('BACK', 'LONG');
						await commands.sendInput('BACK', 'RELEASE');
					} catch { /* ignore */ }
					await new Promise(r => setTimeout(r, 500));
					try { await commands.exitApp(); } catch { /* ignore */ }
					await new Promise(r => setTimeout(r, 600));
				} else {
					throw err;
				}
			}
		}
		await commands.startApp(appName, args);
	}

	async function startScreenApp(app: typeof ESP8266_APPS[0]): Promise<void> {
		if (!$flipper || screenStarting || screenRunning) return;
		screenStarting = true;
		activeAppId = app.id;

		const rpc = $connectionState.rpc;
		const commands = $connectionState.commands;
		if (!rpc || !commands) { screenStarting = false; return; }

		// Check UART module conflict
		const currentModule = get(activeUartModule);
		if (currentModule && currentModule !== 'esp8266') {
			addLog('error', 'esp8266', `Another UART module (${currentModule}) is active. Disconnect it first.`);
			screenStarting = false;
			activeAppId = null;
			return;
		}

		addLog('command', 'esp8266', `Starting ${app.label}`);

		try {
			// Step 1: Stop any existing screen stream
			previousOnStreamMessage = rpc.onStreamMessage;
			try { await commands.stopScreenStream(); } catch { /* ignore */ }
			await new Promise(r => setTimeout(r, 200));

			// Step 2: Start the app
			await tryStartApp(commands, app.appName, app.appArgs);
			activeUartModule.set('esp8266');
			await new Promise(r => setTimeout(r, 800));

			// Step 3: Start screen stream
			rpc.onStreamMessage = handleScreenFrame;
			await commands.startScreenStream();

			screenRunning = true;
			_rawFrameCount = 0;
			screenFrameCount = 0;
			addLog('info', 'esp8266', `${app.label} active — watching Flipper screen`);
		} catch (err) {
			addLog('error', 'esp8266', `Failed to start ${app.label}: ${(err as Error).message}`);
			if (rpc) rpc.onStreamMessage = previousOnStreamMessage;
			activeAppId = null;
			activeUartModule.set(null);
		} finally {
			screenStarting = false;
		}
	}

	async function stopScreenApp(): Promise<void> {
		const rpc = $connectionState.rpc;
		const commands = $connectionState.commands;

		try {
			if (commands) {
				for (let i = 0; i < 3; i++) {
					try { await commands.sendButtonPress('BACK'); } catch { /* ignore */ }
					await new Promise(r => setTimeout(r, 200));
				}
				try {
					await commands.sendInput('BACK', 'PRESS');
					await new Promise(r => setTimeout(r, 800));
					await commands.sendInput('BACK', 'LONG');
					await commands.sendInput('BACK', 'RELEASE');
				} catch { /* ignore */ }
				await new Promise(r => setTimeout(r, 500));
				try { await commands.exitApp(); } catch { /* may already be exited */ }
				await commands.stopScreenStream();
			}
		} catch (err) {
			addLog('error', 'esp8266', `Stop error: ${(err as Error).message}`);
		}

		if (rpc) {
			rpc.onStreamMessage = previousOnStreamMessage;
		}

		// Clear canvas
		const ctx = screenCanvas?.getContext('2d');
		if (ctx) ctx.clearRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);

		screenRunning = false;
		activeAppId = null;
		activeUartModule.set(null);
		addLog('info', 'esp8266', 'ESP8266 app stopped');
	}

	function sendScreenInput(key: InputKey): void {
		if (!screenRunning) return;
		$connectionState.commands?.sendButtonPress(key);
	}

	// Keyboard handler for screen mode
	const KEY_MAP: Record<string, InputKey> = {
		ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT',
		ArrowRight: 'RIGHT', Enter: 'OK', Escape: 'BACK', Backspace: 'BACK'
	};

	function handleScreenKeydown(event: KeyboardEvent): void {
		if (!screenRunning) return;
		const fk = KEY_MAP[event.key];
		if (fk) {
			event.preventDefault();
			sendScreenInput(fk);
		}
	}
</script>

<svelte:window onkeydown={handleScreenKeydown} />

<div class="esp-manager">
	<div class="screen-section">
		<div class="screen-controls card">
			<div class="screen-top-row">
				<div class="app-buttons">
					{#each ESP8266_APPS as app}
						<button class="app-btn" class:app-active={activeAppId === app.id && screenRunning}
							onclick={() => screenRunning && activeAppId === app.id ? stopScreenApp() : startScreenApp(app)}
							disabled={screenStarting || (screenRunning && activeAppId !== app.id) || !$isConnected}
							title={app.description}>
							{activeAppId === app.id && screenRunning ? `■ ${app.label}` : `▶ ${app.label}`}
						</button>
					{/each}
				</div>

				{#if screenRunning}
					<div class="stream-info">
						<span class="text-primary text-xs">{screenFps} FPS</span>
						<span class="text-dim text-xs">{screenFrameCount} frames</span>
						<button class="danger" style="font-size: 10px; padding: 2px 8px;" onclick={stopScreenApp}>STOP</button>
					</div>
				{/if}
			</div>

			<!-- Screen + D-Pad -->
			<div class="screen-dpad-area">
				<div class="screen-container">
					<canvas
						bind:this={screenCanvas}
						width={SCREEN_WIDTH}
						height={SCREEN_HEIGHT}
						class="esp8266-screen-canvas"
					></canvas>
					{#if !screenRunning && !screenStarting}
						<div class="screen-overlay">
							<span class="text-dim text-xs">Select an app to start</span>
						</div>
					{/if}
					{#if screenStarting}
						<div class="screen-overlay">
							<span class="text-warning text-xs">Starting ESP8266 app<span class="loading-dots"></span></span>
						</div>
					{/if}
				</div>

				{#if screenRunning}
					<div class="controls-panel">
						<div class="esp-dpad">
							<div class="dpad-row">
								<div class="dpad-spacer"></div>
								<button class="dpad-btn" onclick={() => sendScreenInput('UP')}>UP</button>
								<div class="dpad-spacer"></div>
							</div>
							<div class="dpad-row">
								<button class="dpad-btn" onclick={() => sendScreenInput('LEFT')}>LEFT</button>
								<button class="dpad-btn dpad-ok" onclick={() => sendScreenInput('OK')}>OK</button>
								<button class="dpad-btn" onclick={() => sendScreenInput('RIGHT')}>RIGHT</button>
							</div>
							<div class="dpad-row">
								<div class="dpad-spacer"></div>
								<button class="dpad-btn" onclick={() => sendScreenInput('DOWN')}>DOWN</button>
								<div class="dpad-spacer"></div>
							</div>
							<div class="dpad-row dpad-back-row">
								<button class="dpad-btn danger" onclick={() => sendScreenInput('BACK')}>BACK</button>
							</div>
						</div>
						<p class="text-dim text-xs" style="text-align: center; margin-top: 4px;">
							Arrow keys / Enter / Esc
						</p>

						<!-- Deauther Quick Commands -->
						{#if DEAUTHER_QUICK_CMDS.length > 0}
							<div class="quick-cmds">
								<div class="quick-cats">
									{#each QUICK_CMD_CATEGORIES as cat}
										<button class="quick-cat" class:active={quickCmdCategory === cat.id}
											onclick={() => quickCmdCategory = cat.id}>
											{cat.label}
										</button>
									{/each}
								</div>
								<div class="quick-list">
									{#each DEAUTHER_QUICK_CMDS.filter(c => c.category === quickCmdCategory) as cmd}
										<button class="quick-btn" onclick={() => executeQuickCmd(cmd)}
											disabled={quickCmdRunning} title={cmd.description}>
											{cmd.label}
										</button>
									{/each}
								</div>
								{#if quickCmdRunning}
									<span class="text-warning text-xs">Navigating<span class="loading-dots"></span></span>
								{/if}
							</div>
						{/if}
					</div>
				{/if}
			</div>
		</div>

		<!-- App descriptions -->
		<div class="apps-info card">
			<span class="info-title text-primary text-xs">ESP8266 APPS</span>
			<div class="info-items">
				{#each ESP8266_APPS as app}
					<div class="info-item">
						<span class="info-label">{app.label.toUpperCase()}</span>
						<span class="info-desc text-dim text-xs">{app.description}</span>
					</div>
				{/each}
			</div>
			<p class="text-dim text-xs" style="margin-top: var(--spacing-sm); line-height: 1.6;">
				Select an app above to launch it on the Flipper. Control it using the D-pad or keyboard arrows.
				Make sure your ESP8266 board is connected to the Flipper's GPIO header.
			</p>
		</div>
	</div>
</div>

<style>
	.esp-manager { display: flex; flex-direction: column; gap: var(--spacing-sm); height: 100%; }

	/* Screen section */
	.screen-section { display: flex; flex-direction: column; gap: var(--spacing-sm); flex: 1; }
	.screen-controls { padding: var(--spacing-sm); }
	.screen-top-row { display: flex; flex-direction: column; gap: var(--spacing-sm); }

	.app-buttons { display: flex; gap: var(--spacing-xs); flex-wrap: wrap; }
	.app-btn {
		font-size: 10px; padding: 4px 10px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text-dim);
		cursor: pointer;
		letter-spacing: 0.5px;
	}
	.app-btn:hover:not(:disabled) { border-color: var(--color-primary); color: var(--color-text); }
	.app-btn.app-active {
		border-color: var(--color-primary);
		color: var(--color-primary);
		background: rgba(0, 255, 65, 0.08);
	}
	.app-btn:disabled { opacity: 0.3; cursor: not-allowed; }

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

	.esp8266-screen-canvas {
		display: block;
		width: 512px; height: 256px;
		image-rendering: pixelated;
	}

	.screen-overlay {
		position: absolute; inset: 0;
		display: flex; align-items: center; justify-content: center;
		background: rgba(10, 10, 15, 0.85);
	}

	/* Controls panel: D-Pad + Quick Commands side by side */
	.controls-panel { display: flex; gap: var(--spacing-md); align-items: flex-start; flex-wrap: wrap; }

	/* D-Pad */
	.esp-dpad { display: flex; flex-direction: column; align-items: center; gap: 4px; margin-top: var(--spacing-sm); }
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

	/* Quick Commands */
	.quick-cmds {
		flex: 1;
		min-width: 200px;
		display: flex;
		flex-direction: column;
		gap: var(--spacing-xs);
		margin-top: var(--spacing-sm);
	}
	.quick-cats { display: flex; gap: 2px; flex-wrap: wrap; }
	.quick-cat {
		font-size: 9px; padding: 3px 8px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		color: var(--color-text-dim);
		background: transparent;
		cursor: pointer;
		letter-spacing: 0.5px;
	}
	.quick-cat.active {
		border-color: var(--color-primary);
		color: var(--color-primary);
		background: rgba(0, 255, 65, 0.05);
	}
	.quick-list { display: flex; flex-wrap: wrap; gap: 4px; }
	.quick-btn {
		font-size: 10px; padding: 4px 10px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--color-text);
		cursor: pointer;
		letter-spacing: 0.3px;
		transition: border-color 0.15s, color 0.15s;
	}
	.quick-btn:hover:not(:disabled) {
		border-color: var(--color-secondary);
		color: var(--color-secondary);
	}
	.quick-btn:disabled { opacity: 0.4; cursor: not-allowed; }

	/* Info panel */
	.apps-info { padding: var(--spacing-sm); }
	.info-title { letter-spacing: 1px; display: block; margin-bottom: var(--spacing-sm); }
	.info-items { display: flex; flex-direction: column; gap: var(--spacing-xs); }
	.info-item { display: flex; gap: var(--spacing-sm); align-items: baseline; }
	.info-label { font-size: 9px; color: var(--color-secondary); font-weight: 700; min-width: 120px; letter-spacing: 0.5px; }
	.info-desc { line-height: 1.5; }
</style>
