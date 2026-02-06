/**
 * iButton key file parser and utilities.
 * Parses Flipper Zero .ibtn files.
 *
 * .ibtn file format:
 *   Filetype: Flipper iButton key
 *   Version: 1
 *   Protocol: Cyfral / Dallas / Metakom
 *   Key Data: AA BB CC DD EE FF GG HH
 */
import type { IButtonParsed } from '$lib/types';

/** Known iButton protocols */
export const IBUTTON_PROTOCOLS = ['Dallas', 'Cyfral', 'Metakom'];

/** Protocol descriptions */
export const IBUTTON_PROTOCOL_INFO: Record<string, string> = {
	Dallas: '1-Wire Dallas DS1990A (8 bytes)',
	Cyfral: 'Cyfral (2 bytes)',
	Metakom: 'Metakom (4 bytes)'
};

/**
 * Parse a .ibtn file content string.
 */
export function parseIButtonFile(content: string): IButtonParsed | null {
	const lines = content.split('\n').map((l) => l.trim()).filter(Boolean);
	if (lines.length < 2) return null;

	const result: IButtonParsed = {
		filetype: '',
		version: 0,
		protocol: '',
		keyData: ''
	};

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
			case 'Protocol':
				result.protocol = value;
				break;
			case 'Key Data':
				result.keyData = value;
				break;
		}
	}

	return result.filetype ? result : null;
}

/**
 * Get protocol description.
 */
export function getProtocolInfo(protocol: string): string {
	return IBUTTON_PROTOCOL_INFO[protocol] || protocol;
}

/**
 * Format key data for display.
 */
export function formatKeyData(keyData: string): string {
	return keyData.toUpperCase();
}
