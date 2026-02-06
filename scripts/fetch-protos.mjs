#!/usr/bin/env node
/**
 * Downloads .proto files from the official Flipper Zero protobuf repository.
 * Usage: node scripts/fetch-protos.mjs
 */
import { writeFileSync, mkdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROTO_DIR = join(__dirname, '..', 'static', 'proto');
const PROTO_SRC_DIR = join(__dirname, '..', 'src', 'lib', 'proto');

const BASE_URL = 'https://raw.githubusercontent.com/flipperdevices/flipperzero-protobuf/dev';

const PROTO_FILES = [
	'flipper.proto',
	'system.proto',
	'storage.proto',
	'gui.proto',
	'gpio.proto',
	'application.proto',
	'desktop.proto',
	'property.proto'
];

async function fetchFile(url) {
	const res = await fetch(url);
	if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`);
	return res.text();
}

async function main() {
	if (!existsSync(PROTO_DIR)) mkdirSync(PROTO_DIR, { recursive: true });
	if (!existsSync(PROTO_SRC_DIR)) mkdirSync(PROTO_SRC_DIR, { recursive: true });

	console.log('Downloading .proto files from flipperdevices/flipperzero-protobuf...\n');

	for (const file of PROTO_FILES) {
		const url = `${BASE_URL}/${file}`;
		try {
			console.log(`  Fetching ${file}...`);
			const content = await fetchFile(url);
			writeFileSync(join(PROTO_DIR, file), content);
			console.log(`  -> Saved to static/proto/${file}`);
		} catch (err) {
			console.error(`  !! Failed: ${err.message}`);
		}
	}

	console.log('\nDone! Proto files saved to static/proto/');
	console.log('Run "npm run proto:build" to generate TypeScript definitions.');
}

main().catch(console.error);
