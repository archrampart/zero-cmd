/**
 * Flipper Zero screen rendering utilities.
 * Handles SSD1306 OLED page-based column-major format.
 * 128x64 display = 128 columns × 8 pages, each byte = 8 vertical pixels.
 */
import type { ScreenColor, ScreenColors } from '$lib/types';

export const SCREEN_WIDTH = 128;
export const SCREEN_HEIGHT = 64;
export const SCREEN_BYTES = (SCREEN_WIDTH * SCREEN_HEIGHT) / 8; // 1024 bytes
const PAGES = SCREEN_HEIGHT / 8; // 8 pages

/**
 * Render Flipper Zero screen data to an ImageData object.
 * SSD1306 format: column-major, 8 pages of 128 bytes each.
 * Each byte = 8 vertical pixels, bit 0 = top pixel of the 8-pixel column.
 * Byte order: page0_col0, page0_col1, ..., page0_col127, page1_col0, ...
 */
export function renderXbmToImageData(
	data: Uint8Array,
	colors: ScreenColors
): ImageData {
	const imageData = new ImageData(SCREEN_WIDTH, SCREEN_HEIGHT);
	const pixels = imageData.data;

	for (let page = 0; page < PAGES; page++) {
		for (let col = 0; col < SCREEN_WIDTH; col++) {
			const byteIndex = page * SCREEN_WIDTH + col;
			const byte = data[byteIndex];

			for (let bit = 0; bit < 8; bit++) {
				const x = col;
				const y = page * 8 + bit;
				const pixelSet = (byte >> bit) & 1;

				const color = pixelSet ? colors.fg : colors.bg;
				const pixelOffset = (y * SCREEN_WIDTH + x) * 4;

				pixels[pixelOffset] = color.r;
				pixels[pixelOffset + 1] = color.g;
				pixels[pixelOffset + 2] = color.b;
				pixels[pixelOffset + 3] = 255;
			}
		}
	}

	return imageData;
}

/**
 * Apply orientation transform to ImageData.
 */
export function applyOrientation(
	imageData: ImageData,
	orientation: number
): ImageData {
	if (orientation === 0) return imageData; // HORIZONTAL - no transform

	const { width, height, data: src } = imageData;

	if (orientation === 1) {
		// HORIZONTAL_FLIP - flip horizontally
		const result = new ImageData(width, height);
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const srcIdx = (y * width + x) * 4;
				const dstIdx = (y * width + (width - 1 - x)) * 4;
				result.data[dstIdx] = src[srcIdx];
				result.data[dstIdx + 1] = src[srcIdx + 1];
				result.data[dstIdx + 2] = src[srcIdx + 2];
				result.data[dstIdx + 3] = src[srcIdx + 3];
			}
		}
		return result;
	}

	if (orientation === 2) {
		// VERTICAL - rotate 90 degrees
		const result = new ImageData(height, width);
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const srcIdx = (y * width + x) * 4;
				const dstIdx = (x * height + (height - 1 - y)) * 4;
				result.data[dstIdx] = src[srcIdx];
				result.data[dstIdx + 1] = src[srcIdx + 1];
				result.data[dstIdx + 2] = src[srcIdx + 2];
				result.data[dstIdx + 3] = src[srcIdx + 3];
			}
		}
		return result;
	}

	if (orientation === 3) {
		// VERTICAL_FLIP - rotate 90 + flip
		const result = new ImageData(height, width);
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const srcIdx = (y * width + x) * 4;
				const dstIdx = ((width - 1 - x) * height + y) * 4;
				result.data[dstIdx] = src[srcIdx];
				result.data[dstIdx + 1] = src[srcIdx + 1];
				result.data[dstIdx + 2] = src[srcIdx + 2];
				result.data[dstIdx + 3] = src[srcIdx + 3];
			}
		}
		return result;
	}

	return imageData;
}

/**
 * Parse a 32-bit color value to RGB components.
 */
export function parseColor(colorValue: number): ScreenColor {
	return {
		r: (colorValue >> 16) & 0xff,
		g: (colorValue >> 8) & 0xff,
		b: colorValue & 0xff
	};
}
