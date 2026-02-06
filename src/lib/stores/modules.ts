/**
 * Module definitions and module-specific state stores.
 */
import { writable } from 'svelte/store';
import type { ModuleDefinition, ScreenStreamState, FileManagerState } from '$lib/types';

/** All available modules */
export const modules: ModuleDefinition[] = [
	{
		id: 'screen',
		name: 'SCREEN MIRROR',
		description: 'Live screen mirroring with virtual D-pad control',
		route: '/screen',
		icon: 'SC',
		requiresConnection: true,
		phase: 1
	},
	{
		id: 'files',
		name: 'FILE MANAGER',
		description: 'Browse, upload, download and manage files on SD card',
		route: '/files',
		icon: 'FM',
		requiresConnection: true,
		phase: 1
	},
	{
		id: 'subghz',
		name: 'SUB-GHZ',
		description: 'Record, play and analyze Sub-GHz radio signals',
		route: '/subghz',
		icon: 'RF',
		requiresConnection: true,
		phase: 2
	},
	{
		id: 'nfc',
		name: 'NFC / RFID',
		description: 'Read, write and emulate NFC and RFID cards',
		route: '/nfc',
		icon: 'NF',
		requiresConnection: true,
		phase: 2
	},
	{
		id: 'ir',
		name: 'INFRARED',
		description: 'Record, play and manage infrared signals',
		route: '/ir',
		icon: 'IR',
		requiresConnection: true,
		phase: 2
	},
	{
		id: 'badusb',
		name: 'BAD USB',
		description: 'Edit and execute DuckyScript payloads',
		route: '/badusb',
		icon: 'BU',
		requiresConnection: true,
		phase: 3
	},
	{
		id: 'gpio',
		name: 'GPIO',
		description: 'Control and monitor GPIO pins',
		route: '/gpio',
		icon: 'GP',
		requiresConnection: true,
		phase: 3
	},
	{
		id: 'esp32',
		name: 'ESP32 / MARAUDER',
		description: 'Wi-Fi tools and Marauder commands via UART',
		route: '/esp32',
		icon: 'E3',
		requiresConnection: true,
		phase: 3
	},
	{
		id: 'esp8266',
		name: 'ESP8266',
		description: 'Wi-Fi deauth and scanning tools via UART',
		route: '/esp8266',
		icon: 'E8',
		requiresConnection: true,
		phase: 4
	},
	{
		id: 'nrf24',
		name: 'NRF24',
		description: 'RF sniffing, MouseJack and scanner tools',
		route: '/nrf24',
		icon: 'NR',
		requiresConnection: true,
		phase: 4
	},
	{
		id: 'bluetooth',
		name: 'BLUETOOTH',
		description: 'BLE spam, HID emulation, FindMy and more',
		route: '/bluetooth',
		icon: 'BT',
		requiresConnection: true,
		phase: 4
	},
	{
		id: 'ibutton',
		name: 'iBUTTON',
		description: 'Read and emulate iButton keys',
		route: '/ibutton',
		icon: 'iB',
		requiresConnection: true,
		phase: 4
	}
];

/** Screen stream state */
export const screenStream = writable<ScreenStreamState>({
	active: false,
	currentFrame: null,
	orientation: 'HORIZONTAL',
	bgColor: 0,
	fgColor: 0x00ff41,
	fps: 0,
	frameCount: 0
});

/** File manager state */
export const fileManager = writable<FileManagerState>({
	currentPath: '/ext',
	entries: [],
	loading: false,
	error: null,
	sortField: 'name',
	sortDirection: 'asc',
	selectedEntries: new Set()
});

/** Active UART module (only one can be active at a time) */
export const activeUartModule = writable<'esp32' | 'esp8266' | 'nrf24' | 'bluetooth' | null>(null);
