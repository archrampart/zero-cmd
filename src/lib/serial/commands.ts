/**
 * High-level typed command API for Flipper Zero RPC.
 * Wraps FlipperRpcClient with ergonomic async methods.
 */
import { PB, PB_System, PB_Storage, PB_Gui, PB_Gpio, PB_App, PB_Desktop } from '$lib/proto/flipper';
import type { FlipperRpcClient } from './rpc';
import type { DeviceInfo, PowerInfo, StorageInfo, FileEntry, InputKey, InputType } from '$lib/types';

const WRITE_CHUNK_SIZE = 512;

// Maps for input key/type enums (lazy-initialized to avoid module load order issues)
let _inputKeyMap: Record<InputKey, number> | null = null;
let _inputTypeMap: Record<InputType, number> | null = null;

function getInputKeyMap(): Record<InputKey, number> {
	if (!_inputKeyMap) {
		_inputKeyMap = {
			UP: PB_Gui.InputKey?.UP ?? 0,
			DOWN: PB_Gui.InputKey?.DOWN ?? 1,
			LEFT: PB_Gui.InputKey?.LEFT ?? 3,
			RIGHT: PB_Gui.InputKey?.RIGHT ?? 2,
			OK: PB_Gui.InputKey?.OK ?? 4,
			BACK: PB_Gui.InputKey?.BACK ?? 5
		};
	}
	return _inputKeyMap;
}

function getInputTypeMap(): Record<InputType, number> {
	if (!_inputTypeMap) {
		_inputTypeMap = {
			PRESS: PB_Gui.InputType?.PRESS ?? 0,
			RELEASE: PB_Gui.InputType?.RELEASE ?? 1,
			SHORT: PB_Gui.InputType?.SHORT ?? 2,
			LONG: PB_Gui.InputType?.LONG ?? 3,
			REPEAT: PB_Gui.InputType?.REPEAT ?? 4
		};
	}
	return _inputTypeMap;
}

export class FlipperCommands {
	private rpc: FlipperRpcClient;

	constructor(rpc: FlipperRpcClient) {
		this.rpc = rpc;
	}

	// ===================== SYSTEM =====================

	async ping(): Promise<void> {
		await this.rpc.sendRequest(
			'systemPingRequest',
			PB_System.PingRequest.create()
		);
	}

	async getDeviceInfo(): Promise<DeviceInfo> {
		const responses = await this.rpc.sendRequestStreaming(
			'systemDeviceInfoRequest',
			PB_System.DeviceInfoRequest.create()
		);

		const info: Record<string, string> = {};
		for (const msg of responses) {
			if (msg.systemDeviceInfoResponse) {
				info[msg.systemDeviceInfoResponse.key] = msg.systemDeviceInfoResponse.value;
			}
		}

		return {
			name: info['hardware_name'] || info['flipper_name'] || 'Flipper Zero',
			model: info['hardware_model'] || 'Unknown',
			firmwareVersion: info['firmware_version'] || info['firmware_commit'] || 'Unknown',
			firmwareOrigin: info['firmware_origin'] || 'Unknown',
			firmwareBuild: info['firmware_build_date'] || 'Unknown',
			protobufVersionMajor: parseInt(info['protobuf_version_major'] || '0'),
			protobufVersionMinor: parseInt(info['protobuf_version_minor'] || '0'),
			hardwareTarget: info['hardware_target'] || 'Unknown',
			hardwareBody: info['hardware_body'] || 'Unknown',
			hardwareConnect: info['hardware_connect'] || 'Unknown',
			hardwareColor: info['hardware_color'] || 'Unknown',
			hardwareRegion: info['hardware_region'] || 'Unknown'
		};
	}

	async getPowerInfo(): Promise<PowerInfo> {
		const responses = await this.rpc.sendRequestStreaming(
			'systemPowerInfoRequest',
			PB_System.PowerInfoRequest.create()
		);

		const info: Record<string, string> = {};
		for (const msg of responses) {
			if (msg.systemPowerInfoResponse) {
				const key = msg.systemPowerInfoResponse.key;
				const value = msg.systemPowerInfoResponse.value;
				if (key) info[key] = value || '';
			}
		}

		const chargeLevel = parseFloat(info['charge_level'] || '0');
		const chargeState = info['charge_state'] || 'unknown';

		return {
			batteryCharge: Math.round(chargeLevel),
			isCharging: chargeState === 'charging',
			chargeState,
			batteryVoltage: parseInt(info['battery_voltage'] || '0'),
			batteryTemp: parseInt(info['battery_temp'] || '0'),
			batteryHealth: parseInt(info['battery_health'] || '0')
		};
	}

	async reboot(mode: 'OS' | 'DFU' | 'UPDATE' = 'OS'): Promise<void> {
		const modeMap = {
			OS: PB_System.RebootRequest.RebootMode.OS,
			DFU: PB_System.RebootRequest.RebootMode.DFU,
			UPDATE: PB_System.RebootRequest.RebootMode.UPDATE
		};

		await this.rpc.sendOneWay(
			'systemRebootRequest',
			PB_System.RebootRequest.create({ mode: modeMap[mode] })
		);
	}

	async getDatetime(): Promise<{ hour: number; minute: number; second: number; day: number; month: number; year: number; weekday: number }> {
		const response = await this.rpc.sendRequest(
			'systemGetDatetimeRequest',
			PB_System.GetDateTimeRequest.create()
		);
		const dt = response.systemGetDatetimeResponse?.datetime;
		return {
			hour: dt?.hour ?? 0,
			minute: dt?.minute ?? 0,
			second: dt?.second ?? 0,
			day: dt?.day ?? 0,
			month: dt?.month ?? 0,
			year: dt?.year ?? 0,
			weekday: dt?.weekday ?? 0
		};
	}

	async getProtobufVersion(): Promise<{ major: number; minor: number }> {
		const response = await this.rpc.sendRequest(
			'systemProtobufVersionRequest',
			PB_System.ProtobufVersionRequest.create()
		);
		return {
			major: response.systemProtobufVersionResponse?.major ?? 0,
			minor: response.systemProtobufVersionResponse?.minor ?? 0
		};
	}

	async playAlert(): Promise<void> {
		await this.rpc.sendRequest(
			'systemPlayAudiovisualAlertRequest',
			PB_System.PlayAudiovisualAlertRequest.create()
		);
	}

	// ===================== STORAGE =====================

	async listDirectory(path: string): Promise<FileEntry[]> {
		const responses = await this.rpc.sendRequestStreaming(
			'storageListRequest',
			PB_Storage.ListRequest.create({ path })
		);

		const entries: FileEntry[] = [];
		for (const msg of responses) {
			if (msg.storageListResponse?.file) {
				for (const file of msg.storageListResponse.file) {
					entries.push({
						name: file.name || '',
						type: file.type === PB_Storage.File.FileType.DIR ? 'DIR' : 'FILE',
						size: file.size ?? 0
					});
				}
			}
		}
		return entries;
	}

	async readFile(path: string): Promise<Uint8Array> {
		const responses = await this.rpc.sendRequestStreaming(
			'storageReadRequest',
			PB_Storage.ReadRequest.create({ path })
		);

		const chunks: Uint8Array[] = [];
		for (const msg of responses) {
			if (msg.storageReadResponse?.file?.data) {
				chunks.push(msg.storageReadResponse.file.data);
			}
		}

		if (chunks.length === 0) return new Uint8Array(0);
		if (chunks.length === 1) return chunks[0];

		// Concatenate all chunks
		const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
		const result = new Uint8Array(totalLength);
		let offset = 0;
		for (const chunk of chunks) {
			result.set(chunk, offset);
			offset += chunk.length;
		}
		return result;
	}

	async writeFile(path: string, data: Uint8Array): Promise<void> {
		const chunks = [];
		for (let i = 0; i < data.length; i += WRITE_CHUNK_SIZE) {
			const end = Math.min(i + WRITE_CHUNK_SIZE, data.length);
			chunks.push(
				PB_Storage.WriteRequest.create({
					path: i === 0 ? path : undefined,
					file: PB_Storage.File.create({
						data: data.subarray(i, end)
					})
				})
			);
		}

		if (chunks.length === 0) {
			chunks.push(
				PB_Storage.WriteRequest.create({
					path,
					file: PB_Storage.File.create({ data: new Uint8Array(0) })
				})
			);
		}

		await this.rpc.sendChunkedRequest('storageWriteRequest', chunks);
	}

	async mkdir(path: string): Promise<void> {
		await this.rpc.sendRequest(
			'storageMkdirRequest',
			PB_Storage.MkdirRequest.create({ path })
		);
	}

	async deleteFile(path: string, recursive: boolean = false): Promise<void> {
		await this.rpc.sendRequest(
			'storageDeleteRequest',
			PB_Storage.DeleteRequest.create({ path, recursive })
		);
	}

	async rename(oldPath: string, newPath: string): Promise<void> {
		await this.rpc.sendRequest(
			'storageRenameRequest',
			PB_Storage.RenameRequest.create({ oldPath, newPath })
		);
	}

	async stat(path: string): Promise<FileEntry> {
		const response = await this.rpc.sendRequest(
			'storageStatRequest',
			PB_Storage.StatRequest.create({ path })
		);

		const file = response.storageStatResponse?.file;
		return {
			name: file?.name || path.split('/').pop() || '',
			type: file?.type === PB_Storage.File.FileType.DIR ? 'DIR' : 'FILE',
			size: file?.size ?? 0
		};
	}

	async getStorageInfo(path: string): Promise<StorageInfo> {
		const response = await this.rpc.sendRequest(
			'storageInfoRequest',
			PB_Storage.InfoRequest.create({ path })
		);

		return {
			totalSpace: response.storageInfoResponse?.totalSpace?.toNumber?.() ?? response.storageInfoResponse?.totalSpace ?? 0,
			freeSpace: response.storageInfoResponse?.freeSpace?.toNumber?.() ?? response.storageInfoResponse?.freeSpace ?? 0
		};
	}

	async getMd5sum(path: string): Promise<string> {
		const response = await this.rpc.sendRequest(
			'storageMd5sumRequest',
			PB_Storage.Md5sumRequest.create({ path })
		);
		return response.storageMd5sumResponse?.md5sum || '';
	}

	// ===================== GUI =====================

	async sendInput(key: InputKey, type: InputType): Promise<void> {
		await this.rpc.sendOneWay(
			'guiSendInputEventRequest',
			PB_Gui.SendInputEventRequest.create({
				key: getInputKeyMap()[key],
				type: getInputTypeMap()[type]
			})
		);
	}

	/**
	 * Simulate a full physical button press: PRESS -> SHORT -> RELEASE.
	 * The Flipper's input system expects this complete sequence to register a button press.
	 * Using just SHORT alone does not work reliably.
	 */
	async sendButtonPress(key: InputKey): Promise<void> {
		await this.sendInput(key, 'PRESS');
		await this.sendInput(key, 'SHORT');
		await this.sendInput(key, 'RELEASE');
	}

	async snapshotScreen(): Promise<Uint8Array> {
		const response = await this.rpc.sendRequest(
			'guiStartScreenStreamRequest',
			PB_Gui.StartScreenStreamRequest.create()
		);
		return response.guiScreenFrame?.data ?? new Uint8Array(0);
	}

	async startScreenStream(): Promise<void> {
		await this.rpc.sendOneWay(
			'guiStartScreenStreamRequest',
			PB_Gui.StartScreenStreamRequest.create()
		);
	}

	async stopScreenStream(): Promise<void> {
		await this.rpc.sendOneWay(
			'guiStopScreenStreamRequest',
			PB_Gui.StopScreenStreamRequest.create()
		);
	}

	// ===================== GPIO =====================

	async setPinMode(pin: number, mode: number): Promise<void> {
		await this.rpc.sendRequest(
			'gpioSetPinMode',
			PB_Gpio.SetPinMode.create({ pin, mode })
		);
	}

	async readPin(pin: number): Promise<number> {
		const response = await this.rpc.sendRequest(
			'gpioReadPin',
			PB_Gpio.ReadPin.create({ pin })
		);
		return response.gpioReadPinResponse?.value ?? 0;
	}

	async writePin(pin: number, value: number): Promise<void> {
		await this.rpc.sendRequest(
			'gpioWritePin',
			PB_Gpio.WritePin.create({ pin, value })
		);
	}

	async setInputPull(pin: number, pullMode: number): Promise<void> {
		await this.rpc.sendRequest(
			'gpioSetInputPull',
			PB_Gpio.SetInputPull.create({ pin, pullMode })
		);
	}

	// ===================== APPLICATION =====================

	async startApp(name: string, args: string = ''): Promise<void> {
		await this.rpc.sendRequest(
			'appStartRequest',
			PB_App.StartRequest.create({ name, args })
		);
	}

	async pressButton(key: string): Promise<void> {
		await this.rpc.sendRequest(
			'appButtonPressRequest',
			PB_App.AppButtonPressRequest.create({ args: key })
		);
	}

	async releaseButton(): Promise<void> {
		await this.rpc.sendRequest(
			'appButtonReleaseRequest',
			PB_App.AppButtonReleaseRequest.create()
		);
	}

	async exitApp(): Promise<void> {
		await this.rpc.sendRequest(
			'appExitRequest',
			PB_App.AppExitRequest.create()
		);
	}

	async loadFile(path: string): Promise<void> {
		await this.rpc.sendRequest(
			'appLoadFileRequest',
			PB_App.AppLoadFileRequest.create({ path })
		);
	}

	// ===================== DESKTOP =====================

	async isDesktopLocked(): Promise<boolean> {
		const response = await this.rpc.sendRequest(
			'desktopIsLockedRequest',
			PB_Desktop.IsLockedRequest.create()
		);
		return response.desktopIsLockedResponse?.locked ?? false;
	}

	async unlockDesktop(): Promise<void> {
		await this.rpc.sendRequest(
			'desktopUnlockRequest',
			PB_Desktop.UnlockRequest.create()
		);
	}
}
