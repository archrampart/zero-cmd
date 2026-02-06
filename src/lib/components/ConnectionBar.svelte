<script lang="ts">
	import { SerialConnection } from '$lib/serial/connection';
	import { connectionState, isConnected, connect, disconnect, cancelAutoReconnect } from '$lib/stores/connection';
	import { deviceInfo, powerInfo, fetchDeviceInfo } from '$lib/stores/device';

	let browserSupported = $state(SerialConnection.isSupported());
	let prevConnected = $state(false);

	$effect(() => {
		if ($isConnected && !prevConnected) {
			fetchDeviceInfo();
		}
		prevConnected = $isConnected;
	});

	function handleConnect() {
		cancelAutoReconnect(); // Stop auto-reconnect when user clicks manually
		if ($isConnected) {
			disconnect();
		} else {
			connect();
		}
	}
</script>

<header class="connection-bar">
	<div class="bar-left">
		<span class="app-title glitch" data-text="ZERO CMD">ZERO CMD</span>
	</div>

	<div class="bar-center">
		<span class="status-dot {$connectionState.status}"></span>
		<span class="status-text">
			{#if $connectionState.status === 'disconnected'}
				OFFLINE
			{:else if $connectionState.status === 'connecting'}
				CONNECTING...
			{:else if $connectionState.status === 'handshaking'}
				HANDSHAKE...
			{:else if $connectionState.status === 'connected'}
				ONLINE
			{:else if $connectionState.status === 'error'}
				ERROR
			{/if}
		</span>
	</div>

	<div class="bar-right">
		{#if $isConnected && $deviceInfo}
			<span class="device-name text-primary">{$deviceInfo.name}</span>
			<span class="text-dim text-xs">v{$deviceInfo.firmwareVersion}</span>
			{#if $powerInfo}
				<span class="battery text-xs" class:text-primary={$powerInfo.batteryCharge > 50}
					class:text-secondary={$powerInfo.batteryCharge > 20 && $powerInfo.batteryCharge <= 50}
					class:text-danger={$powerInfo.batteryCharge <= 20}>
					BAT:{$powerInfo.batteryCharge}%{$powerInfo.isCharging ? '⚡' : ''}
				</span>
			{/if}
		{/if}

		{#if !browserSupported}
			<span class="text-danger text-xs">NO WEB SERIAL</span>
		{:else}
			<button
				onclick={handleConnect}
				class:danger={$isConnected}
				disabled={$connectionState.status === 'connecting' || $connectionState.status === 'handshaking'}
			>
				{$isConnected ? 'DISCONNECT' : 'CONNECT'}
			</button>
		{/if}
	</div>
</header>

<style>
	.connection-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: var(--spacing-sm) var(--spacing-md);
		background: var(--color-bg-elevated);
		border-bottom: 1px solid var(--color-border);
		height: var(--header-height);
		flex-shrink: 0;
		z-index: 100;
	}
	.bar-left, .bar-center, .bar-right {
		display: flex;
		align-items: center;
		gap: var(--spacing-sm);
	}
	.bar-left { flex: 1; }
	.bar-center { flex: 0 0 auto; }
	.bar-right { flex: 1; justify-content: flex-end; }
	.app-title {
		font-size: var(--font-size-lg);
		font-weight: 700;
		color: var(--color-primary);
		letter-spacing: 3px;
	}
	.status-text {
		font-size: var(--font-size-xs);
		color: var(--color-text-dim);
		letter-spacing: 1px;
	}
	.device-name { font-weight: 700; font-size: var(--font-size-sm); }
	.battery { margin-left: var(--spacing-xs); }
</style>
