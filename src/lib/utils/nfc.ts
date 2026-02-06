/**
 * NFC/RFID card file parser and utilities.
 * Parses Flipper Zero .nfc files.
 *
 * .nfc file format:
 *   Filetype: Flipper NFC device
 *   Version: 4
 *   Device type: NTAG/Ultralight / Mifare Classic / ...
 *   UID: AA BB CC DD EE FF GG
 *   ATQA: 44 00
 *   SAK: 00
 *   Data format: ...
 *   Page 0: AA BB CC DD
 *   Block 0: AA BB CC DD EE FF ...
 */
import type { NfcParsed } from '$lib/types';

/** Known NFC device types with display names */
export const NFC_DEVICE_TYPES: Record<string, string> = {
	'NTAG/Ultralight': 'NTAG / Ultralight',
	'NTAG203': 'NTAG 203',
	'NTAG213': 'NTAG 213',
	'NTAG215': 'NTAG 215',
	'NTAG216': 'NTAG 216',
	'NTAGI2C1K': 'NTAG I2C 1K',
	'NTAGI2C2K': 'NTAG I2C 2K',
	'Mifare Ultralight': 'Mifare Ultralight',
	'Mifare Classic': 'Mifare Classic',
	'Mifare Classic 1K': 'Mifare Classic 1K',
	'Mifare Classic 4K': 'Mifare Classic 4K',
	'Mifare DESFire': 'Mifare DESFire',
	'EMV': 'EMV (Bank Card)',
	'Mifare Mini': 'Mifare Mini'
};

/**
 * Parse a .nfc file content string into structured data.
 */
export function parseNfcFile(content: string): NfcParsed | null {
	const lines = content.split('\n').map((l) => l.trim()).filter(Boolean);
	if (lines.length < 2) return null;

	const result: NfcParsed = {
		filetype: '',
		version: 0,
		deviceType: '',
		uid: ''
	};

	const blocks: Record<number, string> = {};
	const pages: Record<number, string> = {};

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
			case 'Device type':
				result.deviceType = value;
				break;
			case 'UID':
				result.uid = value;
				break;
			case 'ATQA':
				result.atqa = value;
				break;
			case 'SAK':
				result.sak = value;
				break;
			case 'Data format':
				result.dataFormat = value;
				break;
			default:
				// Parse Page N: or Block N:
				const pageMatch = key.match(/^Page (\d+)$/);
				if (pageMatch) {
					pages[parseInt(pageMatch[1])] = value;
				}
				const blockMatch = key.match(/^Block (\d+)$/);
				if (blockMatch) {
					blocks[parseInt(blockMatch[1])] = value;
				}
				break;
		}
	}

	if (Object.keys(pages).length > 0) result.pages = pages;
	if (Object.keys(blocks).length > 0) result.blocks = blocks;

	return result.filetype ? result : null;
}

/**
 * Get human-readable device type name.
 */
export function formatDeviceType(deviceType: string): string {
	return NFC_DEVICE_TYPES[deviceType] || deviceType;
}

/**
 * Format UID for display.
 */
export function formatUid(uid: string): string {
	return uid.toUpperCase();
}

/**
 * Get the number of data pages/blocks.
 */
export function getDataSize(parsed: NfcParsed): number {
	if (parsed.pages) return Object.keys(parsed.pages).length;
	if (parsed.blocks) return Object.keys(parsed.blocks).length;
	return 0;
}
