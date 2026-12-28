import { io } from 'socket.io-client';
import { beforeAll, describe, expect, it } from 'vitest';
import { KumaAdmin } from '../src/kuma-admin.js';

// Runs only where a throwaway Uptime Kuma is available, which is in CI.
const url = process.env.VMON_TEST_KUMA_URL ?? '';
const account = { url, user: 'owner', password: 'Throwaway-password-1' };

describe.skipIf(!url)('a real Uptime Kuma', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    const socket = io(url, { transports: ['websocket'] });
    await new Promise<void>((resolve) => socket.once('loginRequired', resolve));
    const reply = await socket.timeout(30_000).emitWithAck('setup', account.user, account.password);
    socket.disconnect();
    expect(reply).toMatchObject({ ok: true });
  }, 60_000);

  it('adds, changes, pauses, resumes and deletes monitors', async () => {
    const kuma = new KumaAdmin(account);
    const input = { name: 'Shop', target: 'https://example.com', intervalSeconds: 60 };
    const id = await kuma.add({ ...input, type: 'http' });
    const other = await kuma.add({
      type: 'port',
      name: 'Mail',
      target: 'mail.example.com',
      port: 25,
      intervalSeconds: 120,
    });
    await kuma.add({ type: 'ping', name: 'Host', target: 'example.com', intervalSeconds: 30 });
    const read = async (key = id) => (await kuma.list()).find((monitor) => monitor.id === key);
    expect(await kuma.list()).toHaveLength(3);
    expect(await read()).toEqual({
      ...input,
      id,
      type: 'http',
      port: null,
      active: true,
      editable: true,
    });
    expect(await read(other)).toMatchObject({ type: 'port', target: 'mail.example.com', port: 25 });

    await kuma.edit(id, { ...input, type: 'http', name: 'New shop', intervalSeconds: 90 });
    expect(await read()).toMatchObject({ name: 'New shop', intervalSeconds: 90, active: true });
    await kuma.change(id, 'pause');
    expect(await read()).toMatchObject({ active: false });
    await kuma.change(id, 'resume');
    expect(await read()).toMatchObject({ active: true });
    await kuma.change(id, 'delete');
    expect(await read()).toBeUndefined();
  });

  it('says why it cannot sign in or find a monitor', async () => {
    const wrong = new KumaAdmin({ ...account, password: 'wrong' });
    await expect(wrong.list()).rejects.toThrow('refused the user or password');
    await expect(new KumaAdmin(account).change('999', 'delete')).rejects.toThrow('no such monitor');
  });
});
