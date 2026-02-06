<script lang="ts">
	import { onMount } from 'svelte';
	import { connectionState, isConnected } from '$lib/stores/connection';
	import { screenStream } from '$lib/stores/modules';
	import { addLog } from '$lib/stores/history';
	import { renderXbmToImageData, applyOrientation, parseColor, SCREEN_WIDTH, SCREEN_HEIGHT, SCREEN_BYTES } from '$lib/utils/screen';
	import { heatshrinkDecompress } from '$lib/utils/heatshrink';
	import type { InputKey, InputType, ScreenColors } from '$lib/types';

	interface Props {
		scale?: number;
	}

	let { scale = 4 }: Props = $props();

	let canvas: HTMLCanvasElement;
	let ctx: CanvasRenderingContext2D | null = $state(null);
	let streaming = $state(false);
	let previousOnStreamMessage: any = null;
	let frameTimes: number[] = [];
	let currentFps = $state(0);
	let fpsInterval: ReturnType<typeof setInterval>;

	onMount(() => {
		ctx = canvas.getContext('2d');
		fpsInterval = setInterval(() => {
			const now = performance.now();
			frameTimes = frameTimes.filter(t => now - t < 1000);
			currentFps = frameTimes.length;
		}, 500);

		return () => {
			if (streaming) stopStream();
			clearInterval(fpsInterval);
		};
	});

	function processFrameData(rawData: Uint8Array): Uint8Array {
		if (rawData.length === SCREEN_BYTES) return rawData;
		if (rawData.length < SCREEN_BYTES && rawData.length > 0) {
			try {
				const decompressed = heatshrinkDecompress(rawData);
				if (decompressed.length >= SCREEN_BYTES) {
					return decompressed.subarray(0, SCREEN_BYTES);
				}
			} catch (err) {
				addLog('error', 'gui', `Decompress failed: ${(err as Error).message}`);
			}
		}
		return rawData;
	}

	function handleScreenFrame(msg: any): void {
		if (!msg.guiScreenFrame || !ctx) return;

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
		frameTimes.push(performance.now());

		screenStream.update(s => ({
			...s,
			currentFrame: data,
			fps: currentFps,
			frameCount: s.frameCount + 1
		}));
	}

	async function startStream(): Promise<void> {
		const rpc = $connectionState.rpc;
		const commands = $connectionState.commands;
		if (!rpc || !commands) return;

		previousOnStreamMessage = rpc.onStreamMessage;
		rpc.onStreamMessage = handleScreenFrame;

		await commands.startScreenStream();
		streaming = true;
		screenStream.update(s => ({ ...s, active: true }));
		addLog('command', 'gui', 'Screen stream started');
	}

	async function stopStream(): Promise<void> {
		const rpc = $connectionState.rpc;
		const commands = $connectionState.commands;
		if (!commands) return;

		await commands.stopScreenStream();
		streaming = false;
		screenStream.update(s => ({ ...s, active: false }));

		if (rpc) {
			rpc.onStreamMessage = previousOnStreamMessage;
		}
		addLog('command', 'gui', 'Screen stream stopped');
	}

	function sendInput(key: InputKey, type: InputType): void {
		$connectionState.commands?.sendInput(key, type);
	}

	function sendShort(key: InputKey): void {
		$connectionState.commands?.sendButtonPress(key);
	}

	const KEY_MAP: Record<string, InputKey> = {
		ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT',
		ArrowRight: 'RIGHT', Enter: 'OK', Escape: 'BACK', Backspace: 'BACK'
	};

	let keysDown = new Set<string>();

	function handleKeydown(event: KeyboardEvent): void {
		if (!streaming || !$isConnected) return;
		const fk = KEY_MAP[event.key];
		if (fk && !keysDown.has(event.key)) {
			event.preventDefault();
			keysDown.add(event.key);
			sendInput(fk, 'PRESS');
		}
	}

	function handleKeyup(event: KeyboardEvent): void {
		if (!streaming || !$isConnected) return;
		const fk = KEY_MAP[event.key];
		if (fk && keysDown.has(event.key)) {
			event.preventDefault();
			keysDown.delete(event.key);
			sendInput(fk, 'SHORT');
			sendInput(fk, 'RELEASE');
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} onkeyup={handleKeyup} />

<div class="screen-mirror">
	<div class="screen-header">
		<span class="text-primary text-sm">SCREEN MIRROR</span>
		<span class="text-dim text-xs">{currentFps} FPS | #{$screenStream.frameCount}</span>
		<button onclick={() => streaming ? stopStream() : startStream()} disabled={!$isConnected}>
			{streaming ? 'STOP' : 'START'}
		</button>
	</div>

	<div class="screen-container crt-screen">
		<canvas
			bind:this={canvas}
			width={SCREEN_WIDTH}
			height={SCREEN_HEIGHT}
			class="screen-canvas"
			style="width: {SCREEN_WIDTH * scale}px; height: {SCREEN_HEIGHT * scale}px;"
		></canvas>
	</div>

	<div class="dpad">
		<div class="dpad-row">
			<div class="dpad-spacer"></div>
			<button class="dpad-btn" onclick={() => sendShort('UP')}>UP</button>
			<div class="dpad-spacer"></div>
		</div>
		<div class="dpad-row">
			<button class="dpad-btn" onclick={() => sendShort('LEFT')}>LEFT</button>
			<button class="dpad-btn dpad-ok" onclick={() => sendShort('OK')}>OK</button>
			<button class="dpad-btn" onclick={() => sendShort('RIGHT')}>RIGHT</button>
		</div>
		<div class="dpad-row">
			<div class="dpad-spacer"></div>
			<button class="dpad-btn" onclick={() => sendShort('DOWN')}>DOWN</button>
			<div class="dpad-spacer"></div>
		</div>
		<div class="dpad-row dpad-back-row">
			<button class="dpad-btn danger" onclick={() => sendShort('BACK')}>BACK</button>
		</div>
	</div>

	<p class="text-dim text-xs mt-sm text-center">
		Keyboard: Arrow keys + Enter (OK) + Esc (BACK)
	</p>
</div>

<style>
	.screen-mirror { display: flex; flex-direction: column; align-items: center; gap: var(--spacing-md); }
	.screen-header {
		display: flex; align-items: center; gap: var(--spacing-md); width: 100%;
		justify-content: space-between;
	}
	.screen-container {
		background: #000;
		padding: var(--spacing-sm);
		border-radius: var(--radius-md);
		box-shadow: 0 0 30px rgba(0, 255, 65, 0.08);
	}
	.screen-canvas {
		display: block;
		image-rendering: pixelated;
		image-rendering: crisp-edges;
	}
	.dpad { display: flex; flex-direction: column; align-items: center; gap: 4px; }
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
</style>
