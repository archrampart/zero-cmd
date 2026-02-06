/**
 * BadUSB / DuckyScript utilities.
 * Parses and validates DuckyScript payloads.
 */

export interface BadUsbScript {
	fileName: string;
	filePath: string;
	size: number;
	content: string | null;
	lineCount: number;
}

// DuckyScript command reference for syntax highlighting and validation
export const DUCKY_COMMANDS = [
	// Keyboard modifiers
	'GUI', 'WINDOWS', 'COMMAND', 'ALT', 'CTRL', 'CONTROL', 'SHIFT',
	// Navigation / action keys
	'ENTER', 'RETURN', 'ESCAPE', 'BACKSPACE', 'TAB', 'SPACE',
	'CAPSLOCK', 'DELETE', 'END', 'HOME', 'INSERT',
	'NUMLOCK', 'PAGEUP', 'PAGEDOWN', 'PRINTSCREEN', 'SCROLLLOCK',
	'UPARROW', 'UP', 'DOWNARROW', 'DOWN', 'LEFTARROW', 'LEFT', 'RIGHTARROW', 'RIGHT',
	// Function keys
	'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
	// Control commands
	'REM', 'DELAY', 'STRING', 'STRINGLN', 'REPEAT',
	'DEFAULT_DELAY', 'DEFAULTDELAY',
	// Flipper-specific
	'ID', 'ALTCHAR', 'ALTSTRING', 'ALTCODE',
	'SYSRQ', 'MENU', 'APP', 'PAUSE', 'BREAK'
] as const;

export const DUCKY_TEMPLATES: { name: string; description: string; script: string }[] = [
	{
		name: 'Hello World',
		description: 'Opens notepad and types a message',
		script: `REM Hello World - Opens notepad and types a message
DELAY 500
GUI r
DELAY 500
STRING notepad
ENTER
DELAY 1000
STRING Hello from Flipper Zero!
ENTER`
	},
	{
		name: 'Lock Workstation',
		description: 'Locks the Windows workstation',
		script: `REM Lock Windows workstation
GUI l`
	},
	{
		name: 'Open Terminal (macOS)',
		description: 'Opens Terminal on macOS',
		script: `REM Open Terminal on macOS
DELAY 500
GUI SPACE
DELAY 500
STRING Terminal
DELAY 500
ENTER`
	},
	{
		name: 'Rick Roll',
		description: 'Opens a browser and navigates to a URL',
		script: `REM Rick Roll
DELAY 500
GUI r
DELAY 500
STRING https://www.youtube.com/watch?v=dQw4w9WgXcQ
ENTER`
	}
];

/**
 * Validate a DuckyScript line.
 * Returns null if valid, or an error message.
 */
export function validateLine(line: string): string | null {
	const trimmed = line.trim();
	if (!trimmed || trimmed.startsWith('REM')) return null;

	const parts = trimmed.split(/\s+/);
	const cmd = parts[0].toUpperCase();

	if (cmd === 'STRING' || cmd === 'STRINGLN') {
		if (parts.length < 2) return `${cmd} requires text argument`;
		return null;
	}

	if (cmd === 'DELAY' || cmd === 'DEFAULT_DELAY' || cmd === 'DEFAULTDELAY') {
		if (parts.length < 2 || isNaN(parseInt(parts[1]))) return `${cmd} requires numeric argument (ms)`;
		return null;
	}

	if (cmd === 'REPEAT') {
		if (parts.length < 2 || isNaN(parseInt(parts[1]))) return `REPEAT requires numeric argument`;
		return null;
	}

	if (cmd === 'ID') {
		return null; // ID command for HID descriptor
	}

	// Check if first word is a known command
	if (!DUCKY_COMMANDS.includes(cmd as any)) {
		return `Unknown command: ${cmd}`;
	}

	return null;
}

/**
 * Validate an entire DuckyScript.
 * Returns array of { line, error } for lines with issues.
 */
export function validateScript(content: string): { line: number; error: string }[] {
	const errors: { line: number; error: string }[] = [];
	const lines = content.split('\n');

	for (let i = 0; i < lines.length; i++) {
		const err = validateLine(lines[i]);
		if (err) errors.push({ line: i + 1, error: err });
	}

	return errors;
}

/**
 * Get script statistics.
 */
export function getScriptStats(content: string): {
	lines: number;
	commands: number;
	delays: number;
	totalDelay: number;
	strings: number;
} {
	const lines = content.split('\n').filter((l) => l.trim());
	let commands = 0;
	let delays = 0;
	let totalDelay = 0;
	let strings = 0;

	for (const line of lines) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith('REM')) continue;
		commands++;

		const parts = trimmed.split(/\s+/);
		const cmd = parts[0].toUpperCase();

		if (cmd === 'DELAY' && parts[1]) {
			delays++;
			totalDelay += parseInt(parts[1]) || 0;
		}
		if (cmd === 'DEFAULT_DELAY' || cmd === 'DEFAULTDELAY') {
			if (parts[1]) totalDelay += parseInt(parts[1]) || 0;
		}
		if (cmd === 'STRING' || cmd === 'STRINGLN') strings++;
	}

	return { lines: lines.length, commands, delays, totalDelay, strings };
}
