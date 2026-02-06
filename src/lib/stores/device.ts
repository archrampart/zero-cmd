/**
 * Device info store - device information, battery, storage.
 */
import { writable, get } from 'svelte/store';
import { flipper } from './connection';
import { addLog } from './history';
import type { DeviceInfo, PowerInfo, StorageInfo } from '$lib/types';

export const deviceInfo = writable<DeviceInfo | null>(null);
export const powerInfo = writable<PowerInfo | null>(null);
export const sdCardInfo = writable<StorageInfo | null>(null);
export const internalInfo = writable<StorageInfo | null>(null);

/**
 * Fetch all device information.
 */
export async function fetchDeviceInfo(): Promise<void> {
	const commands = get(flipper);
	if (!commands) return;

	try {
		const info = await commands.getDeviceInfo();
		deviceInfo.set(info);
		addLog('response', 'system', `Device: ${info.name} | FW: ${info.firmwareVersion}`);
	} catch (err) {
		addLog('error', 'system', `Failed to get device info: ${(err as Error).message}`);
	}

	try {
		const power = await commands.getPowerInfo();
		powerInfo.set(power);
		addLog('info', 'system', `Power: ${power.batteryCharge}% charging=${power.isCharging}`);
	} catch (err) {
		addLog('warning', 'system', `Power info failed: ${(err as Error).message}`);
	}

	try {
		const sd = await commands.getStorageInfo('/ext');
		sdCardInfo.set(sd);
	} catch {
		/* SD card may not be present */
	}

	try {
		const int = await commands.getStorageInfo('/int');
		internalInfo.set(int);
	} catch {
		/* ignore */
	}
}

/**
 * Refresh power info only.
 */
export async function refreshPowerInfo(): Promise<void> {
	const commands = get(flipper);
	if (!commands) return;

	try {
		const power = await commands.getPowerInfo();
		powerInfo.set(power);
	} catch {
		/* ignore */
	}
}
