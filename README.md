# Zero CMD

Web-based command center for Flipper Zero. Connect via USB Serial and control all modules from your browser.

## Features

- **Screen Mirror** — Live screen streaming with virtual D-pad
- **File Manager** — Browse, upload and download files on SD card
- **Sub-GHz** — Record, play and analyze radio signals
- **NFC / RFID** — Read, write and emulate cards
- **Infrared** — Record and play IR signals
- **Bad USB** — Edit and run DuckyScript payloads
- **GPIO** — Control and monitor GPIO pins
- **ESP32 / Marauder** — Wi-Fi pentesting with screen stream + quick commands
- **ESP8266 / Deauther** — Wi-Fi deauth tools
- **NRF24** — MouseJack, scanner, sniffer, channel scanner
- **Bluetooth** — BLE spam, HID emulation, FindMy, and more
- **iButton** — Read and emulate iButton keys

## Requirements

- Node.js 18+
- Flipper Zero with Momentum firmware
- Chrome/Edge browser (Web Serial API)

## Setup

```bash
npm install
npm run dev
```

Open `http://localhost:5173` in your browser and connect your Flipper Zero via USB.

## License

MIT License - see [LICENSE](LICENSE) for details.

[archrampart.com](https://www.archrampart.com)
