/**
 * Varint encoding/decoding for protobuf message framing.
 * Protobuf uses variable-length integer encoding where the MSB of each byte
 * indicates if more bytes follow (1 = more, 0 = last byte).
 */

/**
 * Encode a non-negative integer as a varint.
 */
export function encodeVarint(value: number): Uint8Array {
	const bytes: number[] = [];
	let v = value >>> 0; // Ensure unsigned 32-bit
	while (v > 0x7f) {
		bytes.push((v & 0x7f) | 0x80);
		v >>>= 7;
	}
	bytes.push(v & 0x7f);
	return new Uint8Array(bytes);
}

/**
 * Decode a varint from a buffer at the given offset.
 * Returns the decoded value and the number of bytes consumed.
 * Throws if the buffer ends before the varint is complete.
 */
export function decodeVarint(
	buffer: Uint8Array,
	offset: number = 0
): { value: number; bytesRead: number } {
	let value = 0;
	let shift = 0;
	let bytesRead = 0;

	while (true) {
		if (offset + bytesRead >= buffer.length) {
			throw new Error('Varint: incomplete - buffer ended before varint complete');
		}

		const byte = buffer[offset + bytesRead];
		value |= (byte & 0x7f) << shift;
		bytesRead++;

		if ((byte & 0x80) === 0) {
			return { value: value >>> 0, bytesRead };
		}

		shift += 7;
		if (shift > 35) {
			throw new Error('Varint: too many bytes (max 5 for 32-bit)');
		}
	}
}

/**
 * Calculate the number of bytes needed to encode a value as a varint.
 */
export function varintSize(value: number): number {
	const v = value >>> 0;
	if (v < 0x80) return 1;
	if (v < 0x4000) return 2;
	if (v < 0x200000) return 3;
	if (v < 0x10000000) return 4;
	return 5;
}
