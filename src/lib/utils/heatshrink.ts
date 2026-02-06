/**
 * Heatshrink decompression for compressed screen frames.
 * Flipper Zero uses heatshrink compression with window_sz2=8, lookahead_sz2=4.
 */

const HEATSHRINK_WINDOW_SZ2 = 8;
const HEATSHRINK_LOOKAHEAD_SZ2 = 4;
const WINDOW_SIZE = 1 << HEATSHRINK_WINDOW_SZ2; // 256

/**
 * Decompress heatshrink-compressed data.
 */
export function heatshrinkDecompress(input: Uint8Array): Uint8Array {
	const output: number[] = [];
	const window = new Uint8Array(WINDOW_SIZE);
	let windowPos = 0;
	let inputBitPos = 0;

	function readBits(count: number): number {
		let value = 0;
		for (let i = 0; i < count; i++) {
			const byteIndex = Math.floor(inputBitPos / 8);
			const bitIndex = 7 - (inputBitPos % 8);

			if (byteIndex >= input.length) {
				return -1;
			}

			value = (value << 1) | ((input[byteIndex] >> bitIndex) & 1);
			inputBitPos++;
		}
		return value;
	}

	function readBit(): number {
		return readBits(1);
	}

	while (true) {
		const tag = readBit();
		if (tag < 0) break;

		if (tag === 1) {
			// Literal byte
			const byte = readBits(8);
			if (byte < 0) break;

			output.push(byte);
			window[windowPos & (WINDOW_SIZE - 1)] = byte;
			windowPos++;
		} else {
			// Back-reference: index is a negative offset from current windowPos
			const rawIndex = readBits(HEATSHRINK_WINDOW_SZ2);
			if (rawIndex < 0) break;

			const rawLength = readBits(HEATSHRINK_LOOKAHEAD_SZ2);
			if (rawLength < 0) break;

			const negOffset = rawIndex + 1;     // actual negative offset (1..256)
			const copyCount = rawLength + 1;    // actual copy length (1..16)

			for (let i = 0; i < copyCount; i++) {
				// negOffset stays constant; windowPos advances each iteration
				// This enables overlapping copies (RLE-style patterns)
				const byte = window[(windowPos - negOffset) & (WINDOW_SIZE - 1)];
				output.push(byte);
				window[windowPos & (WINDOW_SIZE - 1)] = byte;
				windowPos++;
			}
		}
	}

	return new Uint8Array(output);
}
