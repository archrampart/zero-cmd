/**
 * Connection state store - manages the full lifecycle of Flipper connection.
 * SerialConnection -> FlipperRpcClient -> FlipperCommands
 *
 * Supports auto-reconnect: if a Flipper was previously paired via requestPort(),
 * the browser remembers it and getPorts() can reconnect without a user gesture.
 */
import { writable, derived, get } from 'svelte/store';
import { SerialConnection } from '$lib/serial/connection';
import { FlipperRpcClient } from '$lib/serial/rpc';
import { FlipperCommands } from '$lib/serial/commands';
import { addLog } from './history';
import type { ConnectionStatus } from '$lib/types';

interface ConnectionStore {
	status: ConnectionStatus;
	error: string | null;
	serial: SerialConnection | null;
	rpc: FlipperRpcClient | null;
	commands: FlipperCommands | null;
}

const initialState: ConnectionStore = {
	status: 'disconnected',
	error: null,
	serial: null,
	rpc: null,
	commands: null
};

export const connectionState = writable<ConnectionStore>(initialState);

/** Derived store: is connected */
export const isConnected = derived(connectionState, ($s) => $s.status === 'connected');

/** Derived store: FlipperCommands instance (null if not connected) */
export const flipper = derived(connectionState, ($s) => $s.commands);

/**
 * Perform the handshake + ping on an already-opened serial connection.
 * Shared between connect() and autoConnect().
 */
async function performHandshake(serial: SerialConnection): Promise<void> {
	// Step 2: Perform RPC handshake
	connectionState.update((s) => ({ ...s, status: 'handshaking', serial }));
	addLog('info', 'rpc', 'Starting RPC session...');

	const rpc = new FlipperRpcClient(serial);

	rpc.onError = (err) => {
		addLog('error', 'rpc', `RPC error: ${err.message}`);
	};

	await rpc.startSession();
	addLog('info', 'rpc', 'RPC session established');

	// Step 3: Create commands instance
	const commands = new FlipperCommands(rpc);

	// Step 4: Verify connection with ping
	await commands.ping();
	addLog('info', 'system', 'Ping successful');

	// Setup disconnect handler with auto-reconnect
	serial.onDisconnect = () => {
		addLog('warning', 'serial', 'USB disconnected');
		connectionState.set({ ...initialState });
		// Try to auto-reconnect after a short delay
		scheduleAutoReconnect();
	};

	// Step 5: Update state to connected
	connectionState.set({
		status: 'connected',
		error: null,
		serial,
		rpc,
		commands
	});

	addLog('info', 'system', 'Connected to Flipper Zero');
}

/**
 * Connect to Flipper Zero via USB (user-initiated, shows port picker).
 */
export async function connect(): Promise<void> {
	const serial = new SerialConnection();

	try {
		// Step 1: Request port and open serial
		connectionState.update((s) => ({ ...s, status: 'connecting', error: null }));
		addLog('info', 'serial', 'Requesting USB serial port...');

		await serial.connect();
		addLog('info', 'serial', 'Serial port opened');

		await performHandshake(serial);
	} catch (err) {
		const message = (err as Error).message || 'Unknown error';
		addLog('error', 'serial', `Connection failed: ${message}`);

		try {
			await serial.disconnect();
		} catch {
			/* ignore */
		}

		connectionState.set({
			...initialState,
			status: 'error',
			error: message
		});
	}
}

/**
 * Auto-connect to a previously paired Flipper (no user gesture needed).
 * Uses navigator.serial.getPorts() which remembers ports the user previously granted.
 * Returns true if auto-connect succeeded.
 */
export async function autoConnect(): Promise<boolean> {
	const state = get(connectionState);
	if (state.status === 'connected' || state.status === 'connecting' || state.status === 'handshaking') {
		return false; // Already connected or in progress
	}

	const serial = new SerialConnection();

	try {
		connectionState.update((s) => ({ ...s, status: 'connecting', error: null }));
		addLog('info', 'serial', 'Auto-reconnecting to Flipper...');

		const found = await serial.connectAuto();
		if (!found) {
			connectionState.set({ ...initialState });
			return false;
		}

		addLog('info', 'serial', 'Serial port opened (auto)');
		await performHandshake(serial);
		return true;
	} catch (err) {
		const message = (err as Error).message || 'Unknown error';
		// Don't log errors for auto-connect attempts (they're expected when device isn't ready)
		addLog('info', 'serial', `Auto-connect: ${message}`);

		try {
			await serial.disconnect();
		} catch {
			/* ignore */
		}

		connectionState.set({ ...initialState });
		return false;
	}
}

/** Auto-reconnect retry state */
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 10;
const RECONNECT_DELAYS = [1000, 2000, 3000, 5000]; // escalating delays

/**
 * Schedule an auto-reconnect attempt after a delay.
 */
function scheduleAutoReconnect(): void {
	if (reconnectTimer) return; // Already scheduled
	if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
		addLog('info', 'serial', 'Auto-reconnect: max attempts reached, giving up');
		reconnectAttempts = 0;
		return;
	}

	const delay = RECONNECT_DELAYS[Math.min(reconnectAttempts, RECONNECT_DELAYS.length - 1)];
	addLog('info', 'serial', `Auto-reconnect in ${delay / 1000}s (attempt ${reconnectAttempts + 1}/${MAX_RECONNECT_ATTEMPTS})...`);

	reconnectTimer = setTimeout(async () => {
		reconnectTimer = null;
		reconnectAttempts++;

		const success = await autoConnect();
		if (success) {
			addLog('info', 'system', 'Auto-reconnected successfully!');
			reconnectAttempts = 0;
		} else {
			// Retry if still disconnected
			const state = get(connectionState);
			if (state.status === 'disconnected') {
				scheduleAutoReconnect();
			}
		}
	}, delay);
}

/** Stop any pending auto-reconnect */
export function cancelAutoReconnect(): void {
	if (reconnectTimer) {
		clearTimeout(reconnectTimer);
		reconnectTimer = null;
	}
	reconnectAttempts = 0;
}

/**
 * Disconnect from Flipper Zero.
 */
export async function disconnect(): Promise<void> {
	cancelAutoReconnect(); // Don't auto-reconnect after manual disconnect
	const state = get(connectionState);

	try {
		if (state.rpc) {
			await state.rpc.stopSession();
		}
	} catch {
		/* ignore */
	}

	try {
		if (state.serial) {
			await state.serial.disconnect();
		}
	} catch {
		/* ignore */
	}

	connectionState.set({ ...initialState });
	addLog('info', 'serial', 'Disconnected');
}

/**
 * Try auto-connect on page load.
 * Called once when the app initializes.
 */
export function initAutoConnect(): void {
	if (typeof window === 'undefined') return;

	// Small delay to let the page render first
	setTimeout(async () => {
		const success = await autoConnect();
		if (success) {
			addLog('info', 'system', 'Auto-connected on page load');
		}
	}, 500);
}

// Expose for debugging / console access
if (typeof window !== 'undefined') {
	(window as any).__flipper = {
		getCommands: () => get(connectionState).commands,
		getRpc: () => get(connectionState).rpc,
		getState: () => get(connectionState)
	};
}
