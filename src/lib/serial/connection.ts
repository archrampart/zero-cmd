/**
 * Web Serial API wrapper for Flipper Zero USB CDC communication.
 */
import { concatUint8Arrays, findSubsequence } from '$lib/utils/bytes';

const FLIPPER_USB_VENDOR_ID = 0x0483; // STMicroelectronics

export class SerialConnection {
	private port: SerialPort | null = null;
	private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
	private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
	private _isOpen = false;

	public onDisconnect: (() => void) | null = null;

	static isSupported(): boolean {
		return 'serial' in navigator;
	}

	get isOpen(): boolean {
		return this._isOpen;
	}

	/**
	 * Request a serial port from the user and open it.
	 */
	async connect(baudRate: number = 230400): Promise<void> {
		if (!SerialConnection.isSupported()) {
			throw new Error('Web Serial API is not supported in this browser');
		}

		this.port = await navigator.serial.requestPort({
			filters: [{ usbVendorId: FLIPPER_USB_VENDOR_ID }]
		});

		await this.openPort(baudRate);
	}

	/**
	 * Try to auto-connect to a previously paired Flipper port.
	 * Returns true if a port was found and opened, false otherwise.
	 * Uses navigator.serial.getPorts() which remembers previously granted ports.
	 */
	async connectAuto(baudRate: number = 230400): Promise<boolean> {
		if (!SerialConnection.isSupported()) return false;

		const ports = await navigator.serial.getPorts();
		const flipperPort = ports.find((p) => {
			const info = p.getInfo();
			return info.usbVendorId === FLIPPER_USB_VENDOR_ID;
		});

		if (!flipperPort) return false;

		this.port = flipperPort;
		await this.openPort(baudRate);
		return true;
	}

	/**
	 * Open an already-selected port.
	 */
	private async openPort(baudRate: number): Promise<void> {
		if (!this.port) throw new Error('No port selected');

		await this.port.open({ baudRate });

		if (!this.port.readable || !this.port.writable) {
			throw new Error('Serial port is not readable/writable');
		}

		this.reader = this.port.readable.getReader();
		this.writer = this.port.writable.getWriter();
		this._isOpen = true;

		// Listen for disconnect
		this.port.addEventListener('disconnect', () => {
			this._isOpen = false;
			this.onDisconnect?.();
		});
	}

	/**
	 * Close the serial connection.
	 */
	async disconnect(): Promise<void> {
		this._isOpen = false;

		try {
			this.reader?.releaseLock();
		} catch {
			/* ignore */
		}
		try {
			this.writer?.releaseLock();
		} catch {
			/* ignore */
		}

		try {
			await this.port?.close();
		} catch {
			/* ignore */
		}

		this.reader = null;
		this.writer = null;
		this.port = null;
	}

	/**
	 * Write data to the serial port.
	 */
	async write(data: Uint8Array): Promise<void> {
		if (!this.writer || !this._isOpen) {
			throw new Error('Serial port is not open');
		}
		await this.writer.write(data);
	}

	/**
	 * Write a string to the serial port.
	 */
	async writeString(str: string): Promise<void> {
		await this.write(new TextEncoder().encode(str));
	}

	/**
	 * Read available data from the serial port.
	 * Returns whatever data is currently available.
	 */
	async read(): Promise<Uint8Array> {
		if (!this.reader || !this._isOpen) {
			throw new Error('Serial port is not open');
		}

		const { value, done } = await this.reader.read();
		if (done || !value) {
			this._isOpen = false;
			throw new Error('Serial port stream ended');
		}
		return value;
	}

	/**
	 * Read data until a specific marker sequence is found.
	 * Returns all data up to and including the marker.
	 */
	async readUntil(marker: Uint8Array, timeoutMs: number = 5000): Promise<Uint8Array> {
		let buffer = new Uint8Array(0);
		const startTime = Date.now();

		while (true) {
			if (Date.now() - startTime > timeoutMs) {
				throw new Error(`readUntil: timeout after ${timeoutMs}ms`);
			}

			const chunk = await this.read();
			buffer = concatUint8Arrays(buffer, chunk);

			const idx = findSubsequence(buffer, marker);
			if (idx >= 0) {
				return buffer.subarray(0, idx + marker.length);
			}
		}
	}

	/**
	 * Get serial port info.
	 */
	getPortInfo(): SerialPortInfo | null {
		return this.port?.getInfo() ?? null;
	}
}
