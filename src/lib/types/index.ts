// ============================================================
// Flipper Zero Web Commander - Type Definitions
// ============================================================

// --- Connection ---
export type ConnectionStatus = 'disconnected' | 'connecting' | 'handshaking' | 'connected' | 'error';

export interface ConnectionState {
	status: ConnectionStatus;
	error: string | null;
	portInfo: SerialPortInfo | null;
}

export interface SerialPortInfo {
	usbVendorId?: number;
	usbProductId?: number;
}

// --- Device ---
export interface DeviceInfo {
	name: string;
	model: string;
	firmwareVersion: string;
	firmwareOrigin: string;
	firmwareBuild: string;
	protobufVersionMajor: number;
	protobufVersionMinor: number;
	hardwareTarget: string;
	hardwareBody: string;
	hardwareConnect: string;
	hardwareColor: string;
	hardwareRegion: string;
}

export interface PowerInfo {
	batteryCharge: number;
	isCharging: boolean;
	chargeState: string;
	batteryVoltage: number;
	batteryTemp: number;
	batteryHealth: number;
}

export interface StorageInfo {
	totalSpace: number;
	freeSpace: number;
}

// --- File System ---
export interface FileEntry {
	name: string;
	type: 'FILE' | 'DIR';
	size: number;
}

export interface FileManagerState {
	currentPath: string;
	entries: FileEntry[];
	loading: boolean;
	error: string | null;
	sortField: 'name' | 'size' | 'type';
	sortDirection: 'asc' | 'desc';
	selectedEntries: Set<string>;
}

// --- GUI / Screen ---
export type InputKey = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT' | 'OK' | 'BACK';
export type InputType = 'PRESS' | 'RELEASE' | 'SHORT' | 'LONG' | 'REPEAT';

export type ScreenOrientation = 'HORIZONTAL' | 'HORIZONTAL_FLIP' | 'VERTICAL' | 'VERTICAL_FLIP';

export interface ScreenColor {
	r: number;
	g: number;
	b: number;
}

export interface ScreenColors {
	fg: ScreenColor;
	bg: ScreenColor;
}

export interface ScreenStreamState {
	active: boolean;
	currentFrame: Uint8Array | null;
	orientation: ScreenOrientation;
	bgColor: number;
	fgColor: number;
	fps: number;
	frameCount: number;
}

// --- GPIO ---
export type GpioPinMode = 'INPUT' | 'OUTPUT' | 'ANALOG';
export type GpioPull = 'NO' | 'UP' | 'DOWN';

export interface GpioPin {
	pin: number;
	name: string;
	mode: GpioPinMode;
	pull: GpioPull;
	value: number;
}

// --- Activity Log ---
export type LogType = 'command' | 'response' | 'error' | 'info' | 'warning';
export type LogModule = 'system' | 'storage' | 'gui' | 'gpio' | 'app' | 'serial' | 'rpc' | 'subghz' | 'nfc' | 'ir' | 'ibutton' | 'badusb' | 'uart';

export interface LogEntry {
	id: number;
	timestamp: Date;
	type: LogType;
	module: LogModule;
	message: string;
}

// --- Modules ---
export interface ModuleDefinition {
	id: string;
	name: string;
	description: string;
	route: string;
	icon: string;
	requiresConnection: boolean;
	phase: number;
}

// --- Sub-GHz ---
export interface SubGhzSignal {
	fileName: string;
	filePath: string;
	size: number;
	parsed: SubGhzParsed | null;
}

export interface SubGhzParsed {
	filetype: string;
	version: number;
	frequency: number;
	preset: string;
	protocol?: string;
	rawData?: number[];
	bitLength?: number;
	key?: string;
	te?: number;
	repeat?: number;
}

export type SubGhzPreset = {
	name: string;
	frequency: number;
	label: string;
};

// --- NFC ---
export interface NfcCard {
	fileName: string;
	filePath: string;
	size: number;
	parsed: NfcParsed | null;
}

export interface NfcParsed {
	filetype: string;
	version: number;
	deviceType: string;
	uid: string;
	atqa?: string;
	sak?: string;
	dataFormat?: string;
	blocks?: Record<number, string>;
	pages?: Record<number, string>;
}

// --- Infrared ---
export interface IrSignal {
	fileName: string;
	filePath: string;
	size: number;
	parsed: IrParsed | null;
}

export interface IrParsed {
	filetype: string;
	version: number;
	signals: IrSignalEntry[];
}

export interface IrSignalEntry {
	name: string;
	type: 'parsed' | 'raw';
	protocol?: string;
	address?: string;
	command?: string;
	frequency?: number;
	dutyCycle?: number;
	data?: number[];
}

// --- iButton ---
export interface IButtonKey {
	fileName: string;
	filePath: string;
	size: number;
	parsed: IButtonParsed | null;
}

export interface IButtonParsed {
	filetype: string;
	version: number;
	protocol: string;
	keyData: string;
}

// --- RPC ---
export interface RpcPendingRequest {
	resolve: (value: any) => void;
	reject: (reason: any) => void;
	timeout: ReturnType<typeof setTimeout>;
}

export interface RpcStreamingCollector {
	messages: any[];
	resolve: (value: any[]) => void;
	reject: (reason: any) => void;
	timeout: ReturnType<typeof setTimeout>;
}
