import { createDecipheriv, generateKeyPairSync, sign, verify } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Devices } from '../src/devices.js';
import type { Message } from '../src/notifier.js';
import { encrypt, loadFirebase, Push } from '../src/push.js';

const example = JSON.parse(
  readFileSync(new URL('../../contract/examples/push.json', import.meta.url), 'utf8'),
) as { key: string; d: string; message: Message };

const decrypt = (d: string, key: string): Message => {
  const data = Buffer.from(d, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'base64'), data.subarray(0, 12));
  cipher.setAAD(Buffer.from('vmon-push-v1'));
  cipher.setAuthTag(data.subarray(-16));
  const text = Buffer.concat([cipher.update(data.subarray(12, -16)), cipher.final()]);
  return JSON.parse(text.toString('utf8')) as Message;
};

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
const account = {
  project_id: 'demo',
  client_email: 'push@demo.example',
  private_key: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }),
};
const services = {
  project_info: { project_number: '123', project_id: 'demo' },
  client: [
    {
      client_info: {
        mobilesdk_app_id: '1:123:android:abc',
        android_client_info: { package_name: 'dev.scyde.vmon' },
      },
      api_key: [{ current_key: 'public-key' }],
    },
  ],
};

let folder: string;
let devices: Devices;
let push: Push | undefined;
let calls: { url: string; init: RequestInit }[];
let answer: () => Response | Promise<Response>;

const pairPhone = (token: string): string => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const code = devices.createCode();
  const id = devices.pair({
    code,
    name: 'Phone',
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    signature: sign('sha256', Buffer.from(`vmon-pair-v1\n${code}`), privateKey).toString('base64'),
  });
  if (!id) throw new Error('pairing failed');
  devices.setPush(id, token, example.key);
  return id;
};
const open = () => {
  push = new Push({
    dbPath: join(folder, 'vmon.db'),
    devices,
    firebase: loadFirebase(folder),
    fetch: (async (url: string, init: RequestInit) => {
      if (url.includes('oauth2')) {
        const jwt = (init.body as URLSearchParams).get('assertion') ?? '';
        const [head, body, signature] = jwt.split('.');
        const text = Buffer.from(`${head}.${body}`);
        const good = verify(
          'sha256',
          text,
          rsa.publicKey,
          Buffer.from(signature ?? '', 'base64url'),
        );
        return Response.json({ access_token: good ? 'access' : 'bad', expires_in: 3600 });
      }
      calls.push({ url, init });
      return answer();
    }) as typeof fetch,
  });
  return push;
};
const delivered = () =>
  calls.map(({ init }) => {
    const { message } = JSON.parse(String(init.body)) as {
      message: { token: string; data: { d: string } };
    };
    return [message.token, decrypt(message.data.d, example.key).title];
  });

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'vmon-'));
  writeFileSync(join(folder, 'service-account.json'), JSON.stringify(account));
  writeFileSync(join(folder, 'google-services.json'), JSON.stringify(services));
  devices = new Devices(join(folder, 'vmon.db'));
  calls = [];
  answer = () => Response.json({});
});
afterEach(() => {
  push?.close();
  push = undefined;
  devices.close();
  rmSync(folder, { recursive: true });
});

describe('push', () => {
  it('encrypts in the way the shared example shows', () => {
    expect(decrypt(example.d, example.key)).toEqual(example.message);
    expect(decrypt(encrypt(example.message, example.key), example.key)).toEqual(example.message);
    expect(encrypt(example.message, example.key)).not.toBe(encrypt(example.message, example.key));
  });

  it('sends to every paired phone, and Google cannot read it', async () => {
    pairPhone('phone-1');
    devices.revoke(pairPhone('phone-2'));
    open().send(example.message);
    await expect.poll(() => calls.length).toBe(1);
    expect(calls[0]?.url).toBe('https://fcm.googleapis.com/v1/projects/demo/messages:send');
    expect(calls[0]?.init.headers).toMatchObject({ authorization: 'Bearer access' });
    expect(String(calls[0]?.init.body)).not.toContain(example.message.title);
    expect(delivered()).toEqual([['phone-1', example.message.title]]);
  });

  it('keeps a message until it can be sent, also over a restart, newest only', async () => {
    pairPhone('phone-1');
    answer = () => Promise.reject(new Error('offline'));
    open().send(example.message);
    await expect.poll(() => calls.length).toBe(1);
    push?.close();
    calls = [];
    answer = () => Response.json({});
    open().send({ ...example.message, title: 'Newer' });
    await expect.poll(delivered).toEqual([['phone-1', 'Newer']]);
    push?.start();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(calls).toHaveLength(1);
  });

  it('forgets a phone that removed the app, and still reaches the others', async () => {
    pairPhone('gone');
    pairPhone('phone-1');
    answer = () => new Response('', { status: calls.length === 1 ? 404 : 200 });
    open().send(example.message);
    await expect.poll(() => calls.length).toBe(2);
    await expect.poll(() => devices.pushTargets().map((t) => t.token)).toEqual(['phone-1']);
  });

  it('refuses files that do not belong together, without quoting them', () => {
    writeFileSync(
      join(folder, 'service-account.json'),
      JSON.stringify({ ...account, project_id: 'other' }),
    );
    expect(() => loadFirebase(folder)).toThrow(/different projects/);
    writeFileSync(join(folder, 'service-account.json'), '{"private_key":"hunter2"}');
    expect(() => loadFirebase(folder)).toThrow(/^(?!.*hunter2).*service-account/);
  });
});
