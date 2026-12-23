import qrcode from 'qrcode';
import { loadConfig } from './config.js';
import { Devices } from './devices.js';
import { pairingText } from './pairing.js';

// Run inside the gateway container. Shows a QR code for one phone.
pairingText(process.env, 'test'); // Complain about settings before making a code.
const devices = new Devices(loadConfig(process.env).dbPath);
const text = pairingText(process.env, devices.createCode());
devices.close();

// Black on white whatever the terminal theme is, or phones cannot read it.
const code = await qrcode.toString(text, { type: 'utf8', errorCorrectionLevel: 'L' });
console.log(code.replace(/^.+$/gm, '\u001b[30;107m$&\u001b[0m'));
if (process.argv.includes('--text')) console.log(`${text}\n`);
console.log('Scan this in vMon. It works once, for 10 minutes. Do not share it.');
