/**
 * Activity log store - tracks all RPC operations, errors, and events.
 */
import { writable } from 'svelte/store';
import type { LogEntry, LogType, LogModule } from '$lib/types';

const MAX_LOG_ENTRIES = 1000;
let logIdCounter = 0;

export const activityLog = writable<LogEntry[]>([]);

export function addLog(type: LogType, module: LogModule, message: string): void {
	const entry: LogEntry = {
		id: logIdCounter++,
		timestamp: new Date(),
		type,
		module,
		message
	};

	activityLog.update((logs) => {
		const updated = [...logs, entry];
		if (updated.length > MAX_LOG_ENTRIES) {
			return updated.slice(-MAX_LOG_ENTRIES);
		}
		return updated;
	});
}

export function clearLog(): void {
	activityLog.set([]);
}
