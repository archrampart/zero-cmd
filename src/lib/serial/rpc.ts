/**
 * Flipper Zero Protobuf RPC Client.
 *
 * Handles the RPC session lifecycle:
 * 1. Handshake: drain buffer, send "start_rpc_session\r", wait for confirmation
 * 2. Message framing: varint-delimited protobuf messages
 * 3. Request/response correlation via command_id
 * 4. Streaming response collection (has_next)
 * 5. Unsolicited message routing (screen frames, app state)
 */
import { PB } from '$lib/proto/flipper';
import { encodeVarint, decodeVarint } from './varint';
import { concatUint8Arrays } from '$lib/utils/bytes';
import type { SerialConnection } from './connection';
import type { RpcPendingRequest, RpcStreamingCollector } from '$lib/types';

const DEFAULT_TIMEOUT = 10000;
const HANDSHAKE_MARKER = new TextEncoder().encode('\n');
const MAX_VALID_MSG_LENGTH = 1024 * 1024; // 1MB sanity check

export class FlipperRpcClient {
	private connection: SerialConnection;
	private commandId = 0;
	private readLoopRunning = false;
	private buffer = new Uint8Array(0);

	/** Pending single-response requests */
	private pendingRequests = new Map<number, RpcPendingRequest>();

	/** Streaming response collectors (multi-message with has_next) */
	private streamingCollectors = new Map<number, RpcStreamingCollector>();

	/** Callback for unsolicited messages (screen frames, app state, etc.) */
	public onStreamMessage: ((msg: any) => void) | null = null;

	/** Callback for connection errors */
	public onError: ((error: Error) => void) | null = null;

	constructor(connection: SerialConnection) {
		this.connection = connection;
	}

	/**
	 * Perform the RPC session handshake.
	 */
	async startSession(): Promise<void> {
		// Step 1: Drain any existing buffer data by reading the CLI prompt
		try {
			await this.connection.readUntil(new TextEncoder().encode('>: '), 3000);
		} catch {
			// It's OK if we don't find the prompt - device may already be in some state
		}

		// Step 2: Send RPC session start command
		await this.connection.writeString('start_rpc_session\r');

		// Step 3: Wait for confirmation newline
		await this.connection.readUntil(HANDSHAKE_MARKER, 5000);

		// Step 4: Start the background read loop
		this.startReadLoop();
	}

	/**
	 * Stop the RPC session and clean up.
	 */
	async stopSession(): Promise<void> {
		this.readLoopRunning = false;

		// Reject all pending requests
		for (const [, req] of this.pendingRequests) {
			clearTimeout(req.timeout);
			req.reject(new Error('RPC session stopped'));
		}
		this.pendingRequests.clear();

		for (const [, col] of this.streamingCollectors) {
			clearTimeout(col.timeout);
			col.reject(new Error('RPC session stopped'));
		}
		this.streamingCollectors.clear();

		// Send stop session message
		try {
			const msg = PB.Main.create({
				commandId: this.nextCommandId(),
				stopSession: PB.StopSession.create()
			});
			await this.sendRaw(msg);
		} catch {
			/* ignore */
		}
	}

	/**
	 * Send a request and wait for a single response.
	 */
	async sendRequest(
		contentField: string,
		payload: any,
		timeoutMs: number = DEFAULT_TIMEOUT
	): Promise<any> {
		const cmdId = this.nextCommandId();

		const msg = PB.Main.create({
			commandId: cmdId,
			[contentField]: payload
		});

		return new Promise((resolve, reject) => {
			const timeout = setTimeout(() => {
				this.pendingRequests.delete(cmdId);
				reject(new Error(`RPC timeout for command ${cmdId} (${contentField})`));
			}, timeoutMs);

			this.pendingRequests.set(cmdId, { resolve, reject, timeout });
			this.sendRaw(msg).catch((err) => {
				this.pendingRequests.delete(cmdId);
				clearTimeout(timeout);
				reject(err);
			});
		});
	}

	/**
	 * Send a request and collect streaming responses (has_next).
	 */
	async sendRequestStreaming(
		contentField: string,
		payload: any,
		timeoutMs: number = 30000
	): Promise<any[]> {
		const cmdId = this.nextCommandId();

		const msg = PB.Main.create({
			commandId: cmdId,
			[contentField]: payload
		});

		return new Promise((resolve, reject) => {
			const timeout = setTimeout(() => {
				this.streamingCollectors.delete(cmdId);
				reject(new Error(`RPC streaming timeout for command ${cmdId} (${contentField})`));
			}, timeoutMs);

			this.streamingCollectors.set(cmdId, { messages: [], resolve, reject, timeout });
			this.sendRaw(msg).catch((err) => {
				this.streamingCollectors.delete(cmdId);
				clearTimeout(timeout);
				reject(err);
			});
		});
	}

	/**
	 * Send multiple chunked requests with has_next flag (for file writes).
	 */
	async sendChunkedRequest(
		contentField: string,
		chunks: any[],
		timeoutMs: number = 30000
	): Promise<any> {
		const cmdId = this.nextCommandId();

		return new Promise(async (resolve, reject) => {
			const timeout = setTimeout(() => {
				this.pendingRequests.delete(cmdId);
				reject(new Error(`RPC chunked timeout for command ${cmdId}`));
			}, timeoutMs);

			this.pendingRequests.set(cmdId, { resolve, reject, timeout });

			try {
				for (let i = 0; i < chunks.length; i++) {
					const isLast = i === chunks.length - 1;
					const msg = PB.Main.create({
						commandId: cmdId,
						hasNext: !isLast,
						[contentField]: chunks[i]
					});
					await this.sendRaw(msg);
				}
			} catch (err) {
				this.pendingRequests.delete(cmdId);
				clearTimeout(timeout);
				reject(err);
			}
		});
	}

	/**
	 * Send a fire-and-forget message (no response expected).
	 * Uses commandId 0 so any response goes to the stream handler.
	 */
	async sendOneWay(contentField: string, payload: any): Promise<void> {
		const msg = PB.Main.create({
			commandId: 0,
			[contentField]: payload
		});
		await this.sendRaw(msg);
	}

	/**
	 * Encode and send a protobuf Main message.
	 */
	private async sendRaw(msg: any): Promise<void> {
		const encoded = PB.Main.encode(msg).finish();
		const varint = encodeVarint(encoded.length);
		await this.connection.write(concatUint8Arrays(varint, encoded));
	}

	/**
	 * Get next command ID.
	 */
	private nextCommandId(): number {
		this.commandId = (this.commandId + 1) & 0x7fffffff;
		// Skip 0 - reserved for fire-and-forget / stream messages
		if (this.commandId === 0) this.commandId = 1;
		return this.commandId;
	}

	/**
	 * Background read loop: continuously reads from serial, accumulates bytes,
	 * and parses complete protobuf messages.
	 */
	private async startReadLoop(): Promise<void> {
		this.readLoopRunning = true;

		while (this.readLoopRunning && this.connection.isOpen) {
			try {
				const chunk = await this.connection.read();
				this.buffer = concatUint8Arrays(this.buffer, chunk);
				this.processBuffer();
			} catch (err) {
				if (this.readLoopRunning) {
					this.onError?.(err as Error);
					this.readLoopRunning = false;
				}
				break;
			}
		}
	}

	/**
	 * Process the accumulated buffer, extracting complete messages.
	 * A message is: [varint: length][protobuf: Main message bytes]
	 */
	private processBuffer(): void {
		let consecutiveErrors = 0;

		while (this.buffer.length > 0) {
			// Try to decode varint length prefix
			let msgLength: number;
			let varintBytes: number;

			try {
				const result = decodeVarint(this.buffer, 0);
				msgLength = result.value;
				varintBytes = result.bytesRead;
			} catch {
				// Incomplete varint - need more data
				break;
			}

			// Sanity check: reject impossibly large messages
			if (msgLength > MAX_VALID_MSG_LENGTH || msgLength === 0) {
				console.warn(`[RPC] Invalid message length: ${msgLength}, attempting re-sync`);
				this.resyncBuffer();
				break;
			}

			// Check if we have the full message
			if (this.buffer.length < varintBytes + msgLength) {
				// Not enough data yet - wait for more
				break;
			}

			// Extract and decode the message
			const msgBytes = this.buffer.subarray(varintBytes, varintBytes + msgLength);
			this.buffer = this.buffer.subarray(varintBytes + msgLength);

			try {
				const msg = PB.Main.decode(msgBytes);
				this.routeMessage(msg);
				consecutiveErrors = 0;
			} catch (err) {
				consecutiveErrors++;
				console.warn(`[RPC] Decode error (${consecutiveErrors}):`, (err as Error).message);

				if (consecutiveErrors >= 3) {
					// Too many consecutive errors - flush and re-sync
					console.error('[RPC] Too many decode errors, flushing buffer');
					this.buffer = new Uint8Array(0);
					break;
				}
				// Single error - skip this message and try the next one
				continue;
			}
		}
	}

	/**
	 * Attempt to re-synchronize the buffer by scanning for a valid varint + protobuf message.
	 */
	private resyncBuffer(): void {
		for (let offset = 1; offset < Math.min(this.buffer.length, 4096); offset++) {
			try {
				const result = decodeVarint(this.buffer, offset);
				if (result.value > 0 && result.value < MAX_VALID_MSG_LENGTH) {
					const totalLen = offset + result.bytesRead + result.value;
					if (totalLen <= this.buffer.length) {
						const msgBytes = this.buffer.subarray(
							offset + result.bytesRead,
							offset + result.bytesRead + result.value
						);
						try {
							PB.Main.decode(msgBytes);
							console.info(`[RPC] Re-synced buffer at offset ${offset}`);
							this.buffer = this.buffer.subarray(offset);
							return;
						} catch {
							// Not a valid message at this offset
						}
					}
				}
			} catch {
				// Invalid varint at this offset
			}
		}

		console.warn('[RPC] Could not re-sync, flushing buffer');
		this.buffer = new Uint8Array(0);
	}

	/**
	 * Route a decoded message to the appropriate handler.
	 */
	private routeMessage(msg: any): void {
		const cmdId = msg.commandId;

		// Command ID 0 is always routed to stream handler (unsolicited / fire-and-forget responses)
		if (cmdId === 0) {
			if (this.onStreamMessage) {
				this.onStreamMessage(msg);
			}
			return;
		}

		// Check streaming collectors first (multi-message responses)
		const collector = this.streamingCollectors.get(cmdId);
		if (collector) {
			if (msg.commandStatus !== PB.CommandStatus.OK && msg.commandStatus !== 0) {
				clearTimeout(collector.timeout);
				this.streamingCollectors.delete(cmdId);
				collector.reject(new Error(`RPC error: ${PB.CommandStatus[msg.commandStatus] || msg.commandStatus}`));
				return;
			}

			collector.messages.push(msg);

			if (!msg.hasNext) {
				clearTimeout(collector.timeout);
				this.streamingCollectors.delete(cmdId);
				collector.resolve(collector.messages);
			}
			return;
		}

		// Check pending single requests
		const pending = this.pendingRequests.get(cmdId);
		if (pending) {
			clearTimeout(pending.timeout);
			this.pendingRequests.delete(cmdId);

			if (msg.commandStatus !== PB.CommandStatus.OK && msg.commandStatus !== 0) {
				pending.reject(new Error(`RPC error: ${PB.CommandStatus[msg.commandStatus] || msg.commandStatus}`));
			} else {
				pending.resolve(msg);
			}
			return;
		}

		// Unmatched response - route to stream handler as fallback
		if (this.onStreamMessage) {
			this.onStreamMessage(msg);
		}
	}
}
