/**
 * Infrared signal file parser and utilities.
 * Parses Flipper Zero .ir files.
 *
 * .ir file format (can contain multiple signals):
 *   Filetype: IR signals file
 *   Version: 1
 *   #
 *   name: Power
 *   type: parsed
 *   protocol: NEC
 *   address: 04 00 00 00
 *   command: 08 00 00 00
 *   #
 *   name: VolUp
 *   type: raw
 *   frequency: 38000
 *   duty_cycle: 0.330000
 *   data: 9024 4512 564 1692 564 ...
 */
import type { IrParsed, IrSignalEntry } from '$lib/types';

/** Common IR protocols */
export const IR_PROTOCOLS = [
	'NEC', 'NECext', 'NEC42', 'NEC42ext',
	'Samsung32', 'RC5', 'RC5X', 'RC6',
	'SIRC', 'SIRC15', 'SIRC20',
	'Kaseikyo', 'RCA', 'Pioneer',
	'Raw'
];

/**
 * Parse a .ir file content string into structured data.
 */
export function parseIrFile(content: string): IrParsed | null {
	const lines = content.split('\n').map((l) => l.trim());

	const result: IrParsed = {
		filetype: '',
		version: 0,
		signals: []
	};

	let currentSignal: Partial<IrSignalEntry> | null = null;

	for (const line of lines) {
		// Comment separator
		if (line === '#' || line === '') {
			if (currentSignal?.name) {
				result.signals.push(currentSignal as IrSignalEntry);
			}
			currentSignal = null;
			continue;
		}

		const colonIdx = line.indexOf(':');
		if (colonIdx < 0) continue;

		const key = line.substring(0, colonIdx).trim();
		const value = line.substring(colonIdx + 1).trim();

		// Header fields
		if (!currentSignal && key === 'Filetype') {
			result.filetype = value;
			continue;
		}
		if (!currentSignal && key === 'Version') {
			result.version = parseInt(value) || 0;
			continue;
		}

		// Signal fields
		if (key === 'name') {
			currentSignal = { name: value };
			continue;
		}

		if (!currentSignal) continue;

		switch (key) {
			case 'type':
				currentSignal.type = value as 'parsed' | 'raw';
				break;
			case 'protocol':
				currentSignal.protocol = value;
				break;
			case 'address':
				currentSignal.address = value;
				break;
			case 'command':
				currentSignal.command = value;
				break;
			case 'frequency':
				currentSignal.frequency = parseInt(value) || 38000;
				break;
			case 'duty_cycle':
				currentSignal.dutyCycle = parseFloat(value) || 0.33;
				break;
			case 'data':
				currentSignal.data = value.split(/\s+/).filter(Boolean).map(Number).filter((n) => !isNaN(n));
				break;
		}
	}

	// Push last signal if exists
	if (currentSignal?.name) {
		result.signals.push(currentSignal as IrSignalEntry);
	}

	return result.filetype ? result : null;
}

/**
 * Format frequency for display.
 */
export function formatIrFrequency(hz: number): string {
	return `${(hz / 1000).toFixed(0)} kHz`;
}

/**
 * Get signal count from parsed file.
 */
export function getSignalCount(parsed: IrParsed): number {
	return parsed.signals.length;
}
