import { loadConfig } from './config.js';
import { Devices } from './devices.js';

// Run inside the gateway container: `list`, or `revoke <id>`.
const [command = 'list', id] = process.argv.slice(2);
const devices = new Devices(loadConfig(process.env).dbPath);

if (command === 'revoke' && id) {
  const done = devices.revoke(id);
  console.log(
    done ? 'Revoked. The phone has no access any more.' : 'No active device has that id.',
  );
  process.exitCode = done ? 0 : 1;
} else if (command === 'list') {
  const rows = devices.list();
  for (const device of rows) {
    const state = device.revokedAt ? 'revoked' : `last sign-in ${device.lastSeenAt ?? 'never'}`;
    console.log(`${device.id}  ${device.name}  ${state}`);
  }
  if (rows.length === 0) console.log('No paired devices.');
} else {
  console.log('Usage: manage-devices.js list | revoke <id>');
  process.exitCode = 1;
}
devices.close();
