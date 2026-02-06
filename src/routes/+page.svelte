<script lang="ts">
	import { isConnected, connect } from '$lib/stores/connection';
	import { deviceInfo, powerInfo, sdCardInfo } from '$lib/stores/device';
	import { modules } from '$lib/stores/modules';
	import { formatBytes } from '$lib/utils/bytes';
	import { SerialConnection } from '$lib/serial/connection';
	import ModuleCard from '$lib/components/ModuleCard.svelte';
	import Terminal from '$lib/components/Terminal.svelte';

	let browserSupported = $state(SerialConnection.isSupported());
</script>

<div class="dashboard fade-in">
	{#if !$isConnected}
		<div class="hero">
			<h1 class="glitch glow-text" data-text="ZERO CMD">ZERO CMD</h1>
			<p class="text-dim mt-md">Web-based command center for Flipper Zero</p>
			<p class="text-dim text-xs mt-sm">USB Serial | Momentum Firmware | All Modules</p>

			{#if browserSupported}
				<button class="filled mt-lg" onclick={connect}>
					CONNECT VIA USB
				</button>
				<p class="text-xs text-dim mt-sm">
					Plug in your Flipper Zero and click connect. Chrome/Edge required.
				</p>
			{:else}
				<div class="card mt-md" style="border-color: var(--color-danger);">
					<p class="text-danger">UNSUPPORTED BROWSER</p>
					<p class="text-dim text-xs mt-sm">
						Web Serial API requires Chrome 89+ or Edge 89+.
					</p>
				</div>
			{/if}
		</div>
	{:else}
		{#if $deviceInfo}
			<div class="device-panel card glow-border">
				<div class="device-grid">
					<div class="field">
						<span class="label">DEVICE</span>
						<span class="value text-primary">{$deviceInfo.name}</span>
					</div>
					<div class="field">
						<span class="label">FIRMWARE</span>
						<span class="value">{$deviceInfo.firmwareVersion}</span>
					</div>
					<div class="field">
						<span class="label">ORIGIN</span>
						<span class="value">{$deviceInfo.firmwareOrigin}</span>
					</div>
					<div class="field">
						<span class="label">PROTOBUF</span>
						<span class="value">v{$deviceInfo.protobufVersionMajor}.{$deviceInfo.protobufVersionMinor}</span>
					</div>
					{#if $powerInfo}
						<div class="field">
							<span class="label">BATTERY</span>
							<span class="value" class:text-primary={$powerInfo.batteryCharge > 50}
								class:text-secondary={$powerInfo.batteryCharge > 20 && $powerInfo.batteryCharge <= 50}
								class:text-danger={$powerInfo.batteryCharge <= 20}>
								{$powerInfo.batteryCharge}% {$powerInfo.isCharging ? '⚡' : ''} ({$powerInfo.chargeState})
							</span>
						</div>
						<div class="field">
							<span class="label">VOLTAGE / TEMP</span>
							<span class="value">
								{($powerInfo.batteryVoltage / 1000).toFixed(2)}V / {$powerInfo.batteryTemp}°C
							</span>
						</div>
					{/if}
					{#if $sdCardInfo}
						<div class="field">
							<span class="label">SD CARD</span>
							<span class="value">
								{formatBytes($sdCardInfo.freeSpace)} free / {formatBytes($sdCardInfo.totalSpace)}
							</span>
						</div>
					{/if}
				</div>
			</div>
		{/if}
	{/if}

	<h2 class="section-title text-primary mt-md">MODULES</h2>
	<div class="module-grid">
		{#each modules as mod}
			<ModuleCard
				title={mod.name}
				description={mod.description}
				icon={mod.icon}
				route={mod.route}
				phase={mod.phase}
				requiresConnection={mod.requiresConnection}
			/>
		{/each}
	</div>

	<div class="mt-md">
		<Terminal />
	</div>
</div>

<style>
	.dashboard { max-width: 1200px; margin: 0 auto; }
	.hero { text-align: center; padding: var(--spacing-xl) 0; }
	.hero h1 { font-size: var(--font-size-xxl); letter-spacing: 4px; }
	.device-panel { margin-bottom: var(--spacing-md); }
	.device-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
		gap: var(--spacing-md);
	}
	.field { display: flex; flex-direction: column; gap: 2px; }
	.label {
		font-size: var(--font-size-xs);
		color: var(--color-text-dim);
		letter-spacing: 1px;
	}
	.value { font-size: var(--font-size-sm); }
	.section-title {
		font-size: var(--font-size-lg);
		letter-spacing: 2px;
		margin-bottom: var(--spacing-md);
	}
	.module-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
		gap: var(--spacing-md);
	}
</style>
