/**
 * Sub-GHz signal file parser and utilities.
 * Parses Flipper Zero .sub files (key-value format).
 *
 * .sub file format:
 *   Filetype: Flipper SubGhz Key File / RAW File
 *   Version: 1
 *   Frequency: 433920000
 *   Preset: FuriHalSubGhzPresetOok650Async
 *   Protocol: Princeton  (for key files)
 *   Bit: 24            (for key files)
 *   Key: AA BB CC DD   (for key files)
 *   RAW_Data: 500 -1000 200 -300 ...  (for raw files)
 */
import type { SubGhzParsed, SubGhzPreset } from '$lib/types';

/** Common Sub-GHz frequency presets */
export const SUBGHZ_PRESETS: SubGhzPreset[] = [
	{ name: '315 MHz', frequency: 315000000, label: 'US Garage' },
	{ name: '390 MHz', frequency: 390000000, label: 'US Gates' },
	{ name: '433.92 MHz', frequency: 433920000, label: 'EU Standard' },
	{ name: '868.35 MHz', frequency: 868350000, label: 'EU Long Range' },
	{ name: '915 MHz', frequency: 915000000, label: 'US ISM' }
];

/**
 * Parse a .sub file content string into structured data.
 */
export function parseSubFile(content: string): SubGhzParsed | null {
	const lines = content.split('\n').map((l) => l.trim()).filter(Boolean);
	if (lines.length < 2) return null;

	const result: SubGhzParsed = {
		filetype: '',
		version: 0,
		frequency: 0,
		preset: ''
	};

	const rawDataParts: number[] = [];

	for (const line of lines) {
		const colonIdx = line.indexOf(':');
		if (colonIdx < 0) continue;

		const key = line.substring(0, colonIdx).trim();
		const value = line.substring(colonIdx + 1).trim();

		switch (key) {
			case 'Filetype':
				result.filetype = value;
				break;
			case 'Version':
				result.version = parseInt(value) || 0;
				break;
			case 'Frequency':
				result.frequency = parseInt(value) || 0;
				break;
			case 'Preset':
				result.preset = value;
				break;
			case 'Protocol':
				result.protocol = value;
				break;
			case 'Bit':
				result.bitLength = parseInt(value) || 0;
				break;
			case 'Key':
				result.key = value;
				break;
			case 'TE':
				result.te = parseInt(value) || 0;
				break;
			case 'Repeat':
				result.repeat = parseInt(value) || 0;
				break;
			case 'RAW_Data':
				// RAW_Data can span multiple lines
				const numbers = value.split(/\s+/).filter(Boolean).map(Number).filter((n) => !isNaN(n));
				rawDataParts.push(...numbers);
				break;
		}
	}

	if (rawDataParts.length > 0) {
		result.rawData = rawDataParts;
	}

	return result.filetype ? result : null;
}

/**
 * Format frequency in Hz to human-readable MHz string.
 */
export function formatFrequency(hz: number): string {
	if (hz === 0) return '—';
	const mhz = hz / 1_000_000;
	// Show full precision for common frequencies
	if (mhz === Math.floor(mhz)) return `${mhz} MHz`;
	return `${mhz.toFixed(2)} MHz`;
}

/**
 * Get a short human-readable preset name from Flipper's internal name.
 */
export function formatPreset(preset: string): string {
	if (preset.includes('Ook270')) return 'OOK 270kHz';
	if (preset.includes('Ook650')) return 'OOK 650kHz';
	if (preset.includes('2FSK')) return '2-FSK';
	if (preset.includes('MSK')) return 'MSK';
	if (preset.includes('Custom')) return 'Custom';
	return preset.replace('FuriHalSubGhzPreset', '').replace('Async', '');
}

/**
 * Determine signal type from parsed data.
 */
export function getSignalType(parsed: SubGhzParsed): 'protocol' | 'raw' {
	if (parsed.protocol && parsed.key) return 'protocol';
	return 'raw';
}

/**
 * Calculate RAW signal duration in microseconds.
 */
export function getRawDuration(rawData: number[]): number {
	return rawData.reduce((sum, val) => sum + Math.abs(val), 0);
}

/**
 * Format microseconds to human-readable string.
 */
export function formatDuration(us: number): string {
	if (us < 1000) return `${us} µs`;
	if (us < 1_000_000) return `${(us / 1000).toFixed(1)} ms`;
	return `${(us / 1_000_000).toFixed(2)} s`;
}
