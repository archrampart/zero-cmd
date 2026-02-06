/**
 * Concatenate multiple Uint8Arrays into a single Uint8Array.
 */
export function concatUint8Arrays(...arrays: Uint8Array[]): Uint8Array {
	if (arrays.length === 0) return new Uint8Array(0);
	if (arrays.length === 1) return arrays[0];

	const totalLength = arrays.reduce((sum, arr) => sum + arr.length, 0);
	const result = new Uint8Array(totalLength);
	let offset = 0;
	for (const arr of arrays) {
		result.set(arr, offset);
		offset += arr.length;
	}
	return result;
}

/**
 * Format byte count to human-readable string.
 */
export function formatBytes(bytes: number): string {
	if (bytes === 0) return '0 B';
	const units = ['B', 'KB', 'MB', 'GB'];
	const k = 1024;
	const i = Math.floor(Math.log(bytes) / Math.log(k));
	const idx = Math.min(i, units.length - 1);
	if (idx === 0) return `${bytes} B`;
	return `${(bytes / Math.pow(k, idx)).toFixed(1)} ${units[idx]}`;
}

/**
 * Find a subsequence (needle) within a Uint8Array (haystack).
 * Returns the index of the first occurrence, or -1 if not found.
 */
export function findSubsequence(haystack: Uint8Array, needle: Uint8Array): number {
	if (needle.length === 0) return 0;
	if (needle.length > haystack.length) return -1;

	outer:
	for (let i = 0; i <= haystack.length - needle.length; i++) {
		for (let j = 0; j < needle.length; j++) {
			if (haystack[i + j] !== needle[j]) continue outer;
		}
		return i;
	}
	return -1;
}

/**
 * Convert a hex string to Uint8Array.
 */
export function hexToBytes(hex: string): Uint8Array {
	const clean = hex.replace(/\s/g, '');
	const bytes = new Uint8Array(clean.length / 2);
	for (let i = 0; i < bytes.length; i++) {
		bytes[i] = parseInt(clean.substring(i * 2, i * 2 + 2), 16);
	}
	return bytes;
}

/**
 * Convert Uint8Array to hex string.
 */
export function bytesToHex(bytes: Uint8Array, separator = ' '): string {
	return Array.from(bytes)
		.map((b) => b.toString(16).padStart(2, '0').toUpperCase())
		.join(separator);
}
