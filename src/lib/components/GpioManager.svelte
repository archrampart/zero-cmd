<script lang="ts">
	import { onMount } from 'svelte';
	import { flipper, isConnected } from '$lib/stores/connection';
	import { addLog } from '$lib/stores/history';
	import type { GpioPin, GpioPinMode, GpioPull } from '$lib/types';

	// Flipper Zero GPIO pin definitions matching proto enum
	const GPIO_PINS: { pin: number; name: string; label: string }[] = [
		{ pin: 0, name: 'PC0', label: '7 / A0' },
		{ pin: 1, name: 'PC1', label: '6 / A1' },
		{ pin: 2, name: 'PC3', label: '4 / A3' },
		{ pin: 3, name: 'PB2', label: '16 / SPI-MISO' },
		{ pin: 4, name: 'PB3', label: '15 / SPI-CLK' },
		{ pin: 5, name: 'PA4', label: '14 / SPI-CS' },
		{ pin: 6, name: 'PA6', label: '13 / SPI-MOSI' },
		{ pin: 7, name: 'PA7', label: '12 / TX' }
	];

	const PIN_MODES: { value: number; label: GpioPinMode }[] = [
		{ value: 0, label: 'OUTPUT' },
		{ value: 1, label: 'INPUT' }
	];

	const PULL_MODES: { value: number; label: GpioPull }[] = [
		{ value: 0, label: 'NO' },
		{ value: 1, label: 'UP' },
		{ value: 2, label: 'DOWN' }
	];

	let pins = $state<GpioPin[]>(
		GPIO_PINS.map((p) => ({
			pin: p.pin,
			name: p.name,
			mode: 'INPUT' as GpioPinMode,
			pull: 'NO' as GpioPull,
			value: 0
		}))
	);
	let loading = $state(false);
	let error = $state<string | null>(null);
	let polling = $state(false);
	let pollIntervalId: ReturnType<typeof setInterval> | null = null;
	let pollMs = $state(500);
	let otgEnabled = $state(false);

	let prevConnected = $state(false);
	$effect(() => {
		if ($isConnected && !prevConnected) {
			readAllPins();
		}
		prevConnected = $isConnected;
	});

	// Cleanup polling on component destroy
	onMount(() => {
		return () => {
			if (pollIntervalId) {
				clearInterval(pollIntervalId);
				pollIntervalId = null;
			}
		};
	});

	async function readAllPins(): Promise<void> {
		if (!$flipper) return;
		loading = true;
		error = null;

		try {
			for (const p of pins) {
				p.value = await $flipper.readPin(p.pin);
			}
			pins = [...pins]; // trigger reactivity
		} catch (err) {
			error = (err as Error).message;
			addLog('error', 'gpio', `Read all pins failed: ${error}`);
		} finally {
			loading = false;
		}
	}

	async function setPinMode(pinIndex: number, modeValue: number): Promise<void> {
		if (!$flipper) return;
		const pin = pins[pinIndex];
		const modeLabel = PIN_MODES.find((m) => m.value === modeValue)?.label || 'INPUT';

		try {
			await $flipper.setPinMode(pin.pin, modeValue);
			pin.mode = modeLabel;
			pins = [...pins];
			addLog('command', 'gpio', `${pin.name} → ${modeLabel}`);
		} catch (err) {
			addLog('error', 'gpio', `Set mode failed: ${(err as Error).message}`);
		}
	}

	async function setPull(pinIndex: number, pullValue: number): Promise<void> {
		if (!$flipper) return;
		const pin = pins[pinIndex];
		const pullLabel = PULL_MODES.find((m) => m.value === pullValue)?.label || 'NO';

		try {
			await $flipper.setInputPull(pin.pin, pullValue);
			pin.pull = pullLabel;
			pins = [...pins];
			addLog('command', 'gpio', `${pin.name} pull → ${pullLabel}`);
		} catch (err) {
			addLog('error', 'gpio', `Set pull failed: ${(err as Error).message}`);
		}
	}

	async function readPin(pinIndex: number): Promise<void> {
		if (!$flipper) return;
		const pin = pins[pinIndex];

		try {
			pin.value = await $flipper.readPin(pin.pin);
			pins = [...pins];
		} catch (err) {
			addLog('error', 'gpio', `Read ${pin.name} failed: ${(err as Error).message}`);
		}
	}

	async function writePin(pinIndex: number, value: number): Promise<void> {
		if (!$flipper) return;
		const pin = pins[pinIndex];

		try {
			await $flipper.writePin(pin.pin, value);
			pin.value = value;
			pins = [...pins];
			addLog('command', 'gpio', `${pin.name} ← ${value}`);
		} catch (err) {
			addLog('error', 'gpio', `Write ${pin.name} failed: ${(err as Error).message}`);
		}
	}

	async function togglePin(pinIndex: number): Promise<void> {
		const pin = pins[pinIndex];
		if (pin.mode === 'OUTPUT') {
			await writePin(pinIndex, pin.value ? 0 : 1);
		} else {
			await readPin(pinIndex);
		}
	}

	function startPolling(): void {
		if (pollIntervalId) return;
		polling = true;
		addLog('info', 'gpio', `Polling started (${pollMs}ms)`);
		pollIntervalId = setInterval(() => {
			if ($isConnected && $flipper) readAllPins();
		}, pollMs);
	}

	function stopPolling(): void {
		if (pollIntervalId) {
			clearInterval(pollIntervalId);
			pollIntervalId = null;
		}
		polling = false;
		addLog('info', 'gpio', 'Polling stopped');
	}

	async function toggleOtg(): Promise<void> {
		if (!$flipper) return;
		// OTG mode not yet in commands - would need to add
		// For now just toggle state
		otgEnabled = !otgEnabled;
		addLog('info', 'gpio', `5V OTG ${otgEnabled ? 'ON' : 'OFF'}`);
	}

	function getPinModeValue(mode: GpioPinMode): number {
		return PIN_MODES.find((m) => m.label === mode)?.value ?? 1;
	}

	function getPullValue(pull: GpioPull): number {
		return PULL_MODES.find((m) => m.label === pull)?.value ?? 0;
	}

	function getPinInfo(pin: GpioPin): string {
		return GPIO_PINS.find((p) => p.pin === pin.pin)?.label || '';
	}
</script>

<div class="gpio-manager">
	<!-- Toolbar -->
	<div class="toolbar">
		<button onclick={readAllPins} disabled={!$isConnected || loading}>
			{loading ? 'READING...' : 'READ ALL'}
		</button>
		{#if polling}
			<button class="danger" onclick={stopPolling}>STOP POLL</button>
		{:else}
			<button onclick={startPolling} disabled={!$isConnected}>
				POLL ({pollMs}ms)
			</button>
		{/if}
		<select bind:value={pollMs} class="poll-select" disabled={polling}>
			<option value={100}>100ms</option>
			<option value={250}>250ms</option>
			<option value={500}>500ms</option>
			<option value={1000}>1s</option>
			<option value={2000}>2s</option>
		</select>
		<button onclick={toggleOtg} disabled={!$isConnected}
			class:active-otg={otgEnabled}>
			5V {otgEnabled ? 'ON' : 'OFF'}
		</button>
	</div>

	{#if error}
		<div class="error-bar text-danger text-xs">{error}</div>
	{/if}

	<!-- Pin Grid -->
	<div class="pin-grid">
		{#each pins as pin, i}
			<div class="pin-card card" class:pin-high={pin.value > 0} class:pin-output={pin.mode === 'OUTPUT'}>
				<div class="pin-header">
					<span class="pin-name">{pin.name}</span>
					<span class="pin-label text-dim text-xs">{getPinInfo(pin)}</span>
				</div>

				<div class="pin-value" class:high={pin.value > 0}>
					<button class="value-btn" onclick={() => togglePin(i)} disabled={!$isConnected}>
						{pin.value > 0 ? 'HIGH' : 'LOW'}
					</button>
				</div>

				<div class="pin-controls">
					<div class="control-row">
						<span class="control-label">MODE</span>
						<select
							value={getPinModeValue(pin.mode)}
							onchange={(e) => setPinMode(i, parseInt((e.target as HTMLSelectElement).value))}
							disabled={!$isConnected}
						>
							{#each PIN_MODES as m}
								<option value={m.value}>{m.label}</option>
							{/each}
						</select>
					</div>

					{#if pin.mode === 'INPUT'}
						<div class="control-row">
							<span class="control-label">PULL</span>
							<select
								value={getPullValue(pin.pull)}
								onchange={(e) => setPull(i, parseInt((e.target as HTMLSelectElement).value))}
								disabled={!$isConnected}
							>
								{#each PULL_MODES as m}
									<option value={m.value}>{m.label}</option>
								{/each}
							</select>
						</div>
					{/if}

					{#if pin.mode === 'OUTPUT'}
						<div class="control-row">
							<button class="write-btn" onclick={() => writePin(i, 1)} disabled={!$isConnected}>SET</button>
							<button class="write-btn" onclick={() => writePin(i, 0)} disabled={!$isConnected}>CLR</button>
						</div>
					{/if}
				</div>
			</div>
		{/each}
	</div>

	<!-- Pin diagram reference -->
	<div class="pin-ref card">
		<span class="text-dim text-xs">PIN HEADER REFERENCE</span>
		<div class="pinout">
			<div class="pin-row">
				<span class="ref-pin">1 · 3V3</span>
				<span class="ref-pin">2 · GND</span>
			</div>
			<div class="pin-row">
				<span class="ref-pin active-ref">3 · PA7</span>
				<span class="ref-pin active-ref">4 · PA6</span>
			</div>
			<div class="pin-row">
				<span class="ref-pin active-ref">5 · PA4</span>
				<span class="ref-pin active-ref">6 · PB3</span>
			</div>
			<div class="pin-row">
				<span class="ref-pin active-ref">7 · PB2</span>
				<span class="ref-pin active-ref">8 · PC3</span>
			</div>
			<div class="pin-row">
				<span class="ref-pin">9 · GND</span>
				<span class="ref-pin active-ref">10 · PC1</span>
			</div>
			<div class="pin-row">
				<span class="ref-pin active-ref">11 · PC0</span>
				<span class="ref-pin">12 · 1W / iBtn</span>
			</div>
			<div class="pin-row">
				<span class="ref-pin">13 · SWC</span>
				<span class="ref-pin">14 · SIO</span>
			</div>
			<div class="pin-row">
				<span class="ref-pin">15 · RX</span>
				<span class="ref-pin">16 · TX</span>
			</div>
			<div class="pin-row">
				<span class="ref-pin">17 · 5V</span>
				<span class="ref-pin">18 · GND</span>
			</div>
		</div>
	</div>
</div>

<style>
	.gpio-manager { display: flex; flex-direction: column; gap: var(--spacing-md); }

	.toolbar { display: flex; gap: var(--spacing-sm); flex-wrap: wrap; align-items: center; }
	.poll-select {
		font-size: var(--font-size-xs);
		padding: 4px 8px;
		background: var(--color-bg-card);
		border: 1px solid var(--color-border);
		color: var(--color-text);
		border-radius: var(--radius-sm);
	}
	.active-otg { border-color: var(--color-secondary) !important; color: var(--color-secondary) !important; }

	.error-bar { padding: var(--spacing-xs) var(--spacing-sm); background: rgba(255, 0, 64, 0.1); border-radius: var(--radius-sm); }

	.pin-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
		gap: var(--spacing-sm);
	}

	.pin-card {
		padding: var(--spacing-sm);
		display: flex;
		flex-direction: column;
		gap: var(--spacing-xs);
		border-left: 3px solid var(--color-border);
		transition: border-color 0.2s;
	}
	.pin-card.pin-high { border-left-color: var(--color-primary); }
	.pin-card.pin-output { border-left-color: var(--color-secondary); }

	.pin-header { display: flex; justify-content: space-between; align-items: center; }
	.pin-name { font-size: var(--font-size-sm); font-weight: 700; color: var(--color-primary); }
	.pin-label { font-size: 9px; }

	.pin-value { text-align: center; padding: var(--spacing-xs) 0; }
	.value-btn {
		font-size: var(--font-size-md);
		font-weight: 700;
		padding: var(--spacing-xs) var(--spacing-md);
		min-width: 80px;
		letter-spacing: 2px;
	}
	.value-btn:not(:disabled) { cursor: pointer; }
	.pin-value.high .value-btn {
		color: var(--color-primary);
		border-color: var(--color-primary);
		box-shadow: 0 0 8px rgba(0, 255, 65, 0.2);
	}

	.pin-controls { display: flex; flex-direction: column; gap: 4px; }
	.control-row { display: flex; align-items: center; gap: var(--spacing-xs); }
	.control-label { font-size: 9px; color: var(--color-text-dim); width: 40px; letter-spacing: 0.5px; }
	.control-row select {
		flex: 1;
		font-size: 10px;
		padding: 2px 4px;
		background: var(--color-bg);
		border: 1px solid var(--color-border);
		color: var(--color-text);
		border-radius: var(--radius-sm);
	}
	.write-btn { font-size: 9px; padding: 2px 8px; flex: 1; }

	.pin-ref { margin-top: var(--spacing-sm); }
	.pinout { display: flex; flex-direction: column; gap: 2px; margin-top: var(--spacing-xs); font-family: var(--font-mono); }
	.pin-row { display: flex; gap: var(--spacing-md); justify-content: center; }
	.ref-pin { font-size: 9px; color: var(--color-text-dim); width: 100px; padding: 1px 4px; }
	.active-ref { color: var(--color-primary); font-weight: 600; }
</style>
