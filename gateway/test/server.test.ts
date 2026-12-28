import { generateKeyPairSync, sign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { Devices } from '../src/devices.js';
import { History } from '../src/history.js';
import { State } from '../src/model.js';
import { Monitor } from '../src/monitor.js';
import { pairingText } from '../src/pairing.js';
import { Push, type Firebase } from '../src/push.js';
import { Actions } from '../src/actions.js';
import { Control } from '../src/control.js';
import { Notifier } from '../src/notifier.js';
import { Updates } from '../src/update.js';
import { buildServer, type ServerOptions } from '../src/server.js';
import { mockSource } from '../src/sources/mock.js';
import type { Source } from '../src/sources/source.js';

const history = new History(':memory:');
let app: FastifyInstance | undefined;
afterEach(() => app?.close());

const phone = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return {
    publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    sign: (text: string) => sign('sha256', Buffer.from(text), privateKey).toString('base64'),
  };
};
type Phone = ReturnType<typeof phone>;

const build = (
  sources: Source[],
  firebase: Firebase | null = null,
  parts: Pick<ServerOptions, 'actions' | 'charts' | 'kumaAdmin'> = {
    actions: null,
    charts: null,
    kumaAdmin: null,
  },
) => {
  let time = Date.now();
  const devices = new Devices(':memory:', () => new Date(time));
  const control = new Control(':memory:', () => new Date(time));
  const notifier = new Notifier({ load: () => null, save: () => undefined }, () => undefined);
  const monitor: Monitor = new Monitor({
    sources,
    history,
    intervalMs: 15_000,
    decorate: (state) =>
      control.apply({
        ...state,
        machines: state.machines.map((machine) => ({
          ...machine,
          actions: parts.actions?.available(machine, monitor.refOf(machine.id)) ?? [],
        })),
      }),
  });
  const push = new Push({
    dbPath: ':memory:',
    devices,
    firebase,
    fetch: () => Promise.reject(new Error('offline')),
  });
  const server = buildServer({
    monitor,
    history,
    devices,
    push,
    control,
    notifier,
    updates: new Updates(() => Promise.reject(new Error('offline'))),
    ...parts,
    version: 'test',
  });
  server.addHook('onClose', () => push.close());
  app = server;

  const pair = (key: Phone, code = devices.createCode(), signature?: string) =>
    server.inject({
      method: 'POST',
      url: '/api/v1/pair',
      payload: {
        code,
        name: 'Test phone',
        publicKey: key.publicKey,
        signature: signature ?? key.sign(`vmon-pair-v1\n${code}`),
      },
    });
  const challenge = async (): Promise<string> =>
    (await server.inject({ method: 'POST', url: '/api/v1/session/challenge' })).json().challenge;
  const signIn = async (key: Phone, deviceId: string, value?: string) => {
    const text = value ?? (await challenge());
    const payload = { deviceId, challenge: text, signature: key.sign(`vmon-session-v1\n${text}`) };
    return server.inject({ method: 'POST', url: '/api/v1/session', payload });
  };
  /** A paired phone that is signed in. */
  const connect = async () => {
    const key = phone();
    const deviceId: string = (await pair(key)).json().deviceId;
    const token: string = (await signIn(key, deviceId)).json().token;
    const headers = { authorization: `Bearer ${token}` };
    return {
      key,
      deviceId,
      headers,
      get: (url: string) => server.inject({ url, headers }),
      post: (url: string, payload: object) =>
        server.inject({ method: 'POST', url, headers, payload }),
    };
  };
  const wait = (ms: number) => (time += ms);
  return { app: server, monitor, devices, pair, challenge, signIn, connect, wait };
};

describe('server', () => {
  it('serves health and a valid state', async () => {
    const { app, monitor, connect } = build([mockSource()]);
    await monitor.check();
    expect((await app.inject('/healthz')).json()).toEqual({ status: 'ok', version: 'test' });
    const state = await (await connect()).get('/api/v1/state');
    expect(state.headers['cache-control']).toBe('no-store');
    expect(State.parse(state.json()).overall).toBe('warning');
  });

  it('pages through the history', async () => {
    let status: 'ok' | 'critical' = 'ok';
    const mock = mockSource();
    const flapping: Source = {
      id: 'flapping',
      demo: true,
      read: async (signal) => {
        const snapshot = await mock.read(signal);
        return { ...snapshot, sites: snapshot.sites.map((s) => ({ ...s, status })) };
      },
    };
    const { monitor, connect } = build([flapping]);
    const { get } = await connect();
    await monitor.check();
    status = 'critical';
    await monitor.check();
    const first = (await get('/api/v1/events?limit=1')).json();
    expect(first.events).toHaveLength(1);
    const next = await get(`/api/v1/events?limit=1&before=${first.nextBefore}`);
    expect(next.json()).toMatchObject({ events: [{ to: 'critical' }], nextBefore: null });
    expect((await get('/api/v1/events?limit=9999')).statusCode).toBe(400);
  });

  it('streams the state at once and after every check', async () => {
    const { app, monitor, devices, connect } = build([mockSource()]);
    const { deviceId, headers } = await connect();
    const address = await app.listen({ host: '127.0.0.1', port: 0 });
    const received: string[] = [];
    const socket = new WebSocket(`${address.replace('http', 'ws')}/api/v1/stream`, {
      headers,
    } as never);
    let closed = 0;
    socket.addEventListener('close', (event) => (closed = event.code));
    socket.addEventListener('message', (message) => {
      received.push(State.parse(JSON.parse(String(message.data))).overall);
    });
    await expect.poll(() => received).toEqual(['unknown']);
    await monitor.check();
    await expect.poll(() => received).toEqual(['unknown', 'warning']);
    devices.revoke(deviceId);
    await monitor.check();
    await expect.poll(() => closed).toBe(4403);
    expect(received).toHaveLength(2);

    const stranger = new WebSocket(`${address.replace('http', 'ws')}/api/v1/stream`);
    let failed = false;
    stranger.addEventListener('error', () => (failed = true));
    await expect.poll(() => failed).toBe(true);
  });
});

describe('access', () => {
  it('is closed to anyone without a paired phone, unknown addresses included', async () => {
    const { app, monitor } = build([mockSource()]);
    await monitor.check();
    for (const url of ['/api/v1/state', '/api/v1/events', '/api/v1/stream', '/nothing', '/']) {
      for (const authorization of [undefined, 'Bearer nonsense', 'Bearer ']) {
        const headers = authorization ? { authorization } : {};
        const answer = await app.inject({ url, headers });
        expect([url, answer.statusCode]).toEqual([url, 401]);
        expect(answer.body).not.toContain('demo');
      }
    }
  });

  it('pairs one phone per code', async () => {
    const { pair, devices } = build([mockSource()]);
    const code = devices.createCode();
    expect((await pair(phone(), code)).statusCode).toBe(200);
    expect((await pair(phone(), code)).statusCode).toBe(403);
    expect(devices.list()).toHaveLength(1);
  });

  it('refuses a wrong or late code, a bad signature and other kinds of keys', async () => {
    const { pair, devices, wait } = build([mockSource()]);
    expect((await pair(phone(), 'made-up')).statusCode).toBe(403);
    const code = devices.createCode();
    expect((await pair(phone(), code, phone().sign(`vmon-pair-v1\n${code}`))).statusCode).toBe(403);
    const other = generateKeyPairSync('ec', { namedCurve: 'secp384r1' });
    const key: Phone = {
      publicKey: other.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
      sign: (text) => sign('sha256', Buffer.from(text), other.privateKey).toString('base64'),
    };
    expect((await pair(key, code)).statusCode).toBe(403);
    wait(11 * 60_000);
    expect((await pair(phone(), code)).statusCode).toBe(403);
    expect(devices.list()).toHaveLength(0);
  });

  it('signs in only with the right key and a fresh challenge', async () => {
    const { connect, signIn, challenge, wait } = build([mockSource()]);
    const { key, deviceId } = await connect();
    expect((await signIn(phone(), deviceId)).statusCode).toBe(400);
    const value = await challenge();
    expect((await signIn(key, deviceId, value)).statusCode).toBe(200);
    expect((await signIn(key, deviceId, value)).statusCode).toBe(400);
    const old = await challenge();
    wait(61_000);
    expect((await signIn(key, deviceId, old)).statusCode).toBe(400);
  });

  it('ends a session after an hour', async () => {
    const { connect, wait } = build([mockSource()]);
    const { get } = await connect();
    expect((await get('/api/v1/state')).statusCode).toBe(200);
    wait(61 * 60_000);
    expect((await get('/api/v1/state')).statusCode).toBe(401);
  });

  it('shows nothing to a revoked phone, at once', async () => {
    const { connect, signIn, devices } = build([mockSource()]);
    const { key, deviceId, get } = await connect();
    const other = await connect();
    expect(devices.revoke(deviceId)).toBe(true);
    expect((await get('/api/v1/state')).statusCode).toBe(401);
    expect((await signIn(key, deviceId)).json()).toEqual({ error: 'device_refused' });
    expect((await other.get('/api/v1/state')).statusCode).toBe(200);
  });

  it('keeps working when many challenges are asked for', async () => {
    const { connect, challenge, devices } = build([mockSource()]);
    for (let i = 0; i < 3000; i++) devices.createChallenge();
    expect(await challenge()).toBeTruthy();
    expect((await (await connect()).get('/api/v1/state')).statusCode).toBe(200);
  });
});

describe('push registration', () => {
  const firebase: Firebase = {
    app: { projectId: 'p', senderId: '1', appId: 'a', apiKey: 'k' },
    account: { project_id: 'p', client_email: 'e', private_key: 'secret-key' },
  };
  const body = { token: 'fcm-token', key: Buffer.alloc(32, 1).toString('base64') };

  it('gives a paired phone the public Firebase values only', async () => {
    const { app, connect, devices } = build([mockSource()], firebase);
    expect((await app.inject('/api/v1/push')).statusCode).toBe(401);
    const { deviceId, headers, get } = await connect();
    const answer = await get('/api/v1/push');
    expect(answer.json()).toEqual({ firebase: firebase.app });
    expect(answer.body).not.toContain('secret-key');

    const post = (payload: object) =>
      app.inject({ method: 'POST', url: '/api/v1/push', headers, payload });
    expect((await post({ ...body, key: 'short' })).statusCode).toBe(400);
    expect((await post(body)).json()).toEqual({ registered: true });
    expect(devices.pushTargets()).toEqual([{ deviceId, ...body }]);
    devices.revoke(deviceId);
    expect(devices.pushTargets()).toEqual([]);
  });

  it('says so when notifications are not set up', async () => {
    const { connect } = build([mockSource()]);
    expect((await (await connect()).get('/api/v1/push')).json()).toEqual({ firebase: null });
  });
});

describe('pairing text', () => {
  it('holds the address, the code and the access token', () => {
    const text = pairingText(
      {
        VMON_PUBLIC_URL: 'https://vmon.example/',
        VMON_ACCESS_CLIENT_ID: 'a.access',
        VMON_ACCESS_CLIENT_SECRET: 's+/=',
      },
      'c0de',
    );
    const query = new URL(text).searchParams;
    expect(Object.fromEntries(query)).toEqual({
      url: 'https://vmon.example',
      code: 'c0de',
      id: 'a.access',
      secret: 's+/=',
    });
  });

  it('insists on https and on both halves of the access token', () => {
    expect(() => pairingText({ VMON_PUBLIC_URL: 'http://vmon.example' }, 'x')).toThrow(/https/);
    const half = { VMON_PUBLIC_URL: 'https://vmon.example', VMON_ACCESS_CLIENT_ID: 'hunter2' };
    expect(() => pairingText(half, 'x')).toThrow(/^(?!.*hunter2).*SECRET/);
  });
});

describe('owner', () => {
  const requests: string[] = [];
  let upstream: Server | undefined;
  afterEach(() => {
    requests.length = 0;
    upstream?.close();
  });
  /** A pretend Proxmox. Nothing here ever reaches a real one. */
  const fakeProxmox = async (exit = 'OK') => {
    upstream = createServer((request, response) => {
      let body = '';
      request.on('data', (part: Buffer) => (body += part.toString()));
      request.on('end', () => {
        requests.push(`${request.method} ${request.url} ${body}`.trim());
        const status = { data: { status: 'stopped', exitstatus: exit } };
        response.end(JSON.stringify(request.method === 'GET' ? status : { data: 'UPID:x' }));
      });
    });
    await new Promise<void>((resolve) => upstream?.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
    return new Actions({ url, token: 'a@pve!b=c', protectedIds: [102], backupStorage: 'backups' });
  };
  const mock = mockSource();
  const withRefs: Source = {
    ...mock,
    read: async (signal) => {
      const snapshot = await mock.read(signal);
      const refs = snapshot.machines.map((m): [string, string] => [
        m.id,
        m.kind === 'host' ? 'node/demo-node' : `guest/demo-node/${m.id.split('-')[1]}`,
      ]);
      return { ...snapshot, refs: new Map(refs) };
    },
  };
  const setUp = async (actions: Actions | null) => {
    const built = build([withRefs], null, { actions, charts: null, kumaAdmin: null });
    await built.monitor.check();
    const client = await built.connect();
    const act = async (action: string, machineId: string, signed = `${action}\n${machineId}`) => {
      const challenge = await built.challenge();
      const signature = client.key.sign(`vmon-action-v1\n${challenge}\n${signed}`);
      return client.post('/api/v1/actions', { action, machineId, challenge, signature });
    };
    return { ...built, client, act };
  };

  it('runs a signed action and writes it down', async () => {
    const { act, client } = await setUp(await fakeProxmox());
    expect((await act('reboot', 'vm-101')).json()).toEqual({ started: true });
    expect((await act('backup', 'ct-201')).statusCode).toBe(200);
    expect(requests).toEqual([
      'POST /api2/json/nodes/demo-node/qemu/101/status/reboot',
      'POST /api2/json/nodes/demo-node/vzdump vmid=201&storage=backups&mode=snapshot&compress=zstd',
    ]);
    const { events } = (await client.get('/api/v1/events')).json();
    expect(events[1]).toMatchObject({
      kind: 'action',
      name: 'demo-web',
      from: 'Test phone',
      to: 'reboot requested',
    });
  });

  it.each([
    ['a host', 'reboot', 'host-1', undefined],
    ['a protected machine', 'shutdown', 'vm-102', undefined],
    ['starting what runs', 'start', 'vm-101', undefined],
    ['a forced stop', 'stop', 'vm-101', undefined],
    ['deleting', 'delete', 'vm-101', undefined],
    ['a signature for something else', 'reboot', 'vm-101', 'start\nvm-103'],
    ['an unknown machine', 'reboot', 'vm-999', undefined],
  ])('refuses %s without asking Proxmox', async (_name, action, id, signed) => {
    const { act } = await setUp(await fakeProxmox());
    expect((await act(action, id, signed)).statusCode).toBeGreaterThanOrEqual(400);
    expect(requests).toEqual([]);
  });

  it('refuses a used or old confirmation', async () => {
    const { client, challenge, wait } = await setUp(await fakeProxmox());
    const text = await challenge();
    const signature = client.key.sign(`vmon-action-v1\n${text}\nreboot\nvm-101`);
    const body = { action: 'reboot', machineId: 'vm-101', challenge: text, signature };
    expect((await client.post('/api/v1/actions', body)).statusCode).toBe(200);
    expect((await client.post('/api/v1/actions', body)).statusCode).toBe(403);
    const old = await challenge();
    wait(10 * 60_000);
    const late = client.key.sign(`vmon-action-v1\n${old}\nreboot\nvm-101`);
    const lateBody = { ...body, challenge: old, signature: late };
    expect((await client.post('/api/v1/actions', lateBody)).statusCode).toBe(403);
    expect(requests).toHaveLength(1);
  });

  it('offers nothing that is not set up', async () => {
    const { act, client, monitor } = await setUp(null);
    expect(monitor.current().machines.every((m) => m.actions.length === 0)).toBe(true);
    expect((await act('reboot', 'vm-101')).statusCode).toBe(403);
    expect((await client.get('/api/v1/monitors')).statusCode).toBe(404);
    expect((await client.get('/api/v1/charts?machine=vm-101&range=1h')).statusCode).toBe(404);
    expect((await client.get('/api/v1/update')).json()).toEqual({ update: null });
  });

  it('acknowledges and mutes', async () => {
    const { client, monitor, app } = await setUp(null);
    const [alert] = monitor.current().alerts;
    await client.post('/api/v1/alerts/acknowledge', { id: alert?.id });
    expect(monitor.current().alerts[0]?.acknowledged).toBe(true);
    await client.post('/api/v1/mute', { key: 'all', minutes: 60 });
    await client.post('/api/v1/mute', { key: 'site:s1', minutes: 60 });
    expect(monitor.current().mutedUntil).not.toBeNull();
    expect(monitor.current().sites.filter((site) => site.mutedUntil)).toHaveLength(1);
    await client.post('/api/v1/mute', { key: 'all', minutes: 0 });
    expect(monitor.current().mutedUntil).toBeNull();
    expect((await client.post('/api/v1/mute', { key: 'x', minutes: 1 })).statusCode).toBe(400);
    const open = await app.inject({ method: 'POST', url: '/api/v1/mute', payload: {} });
    expect(open.statusCode).toBe(401);
  });
});

describe('contract', () => {
  it('has an example that matches the schema', async () => {
    const file = new URL('../../contract/examples/state.json', import.meta.url);
    expect(() => State.parse(JSON.parse('{}'))).toThrow();
    State.parse(JSON.parse(await readFile(file, 'utf8')));
  });
});

describe('config', () => {
  const live = {
    VMON_MODE: 'live',
    VMON_PULSE_URL: 'http://pulse.example:7655/',
    VMON_PULSE_TOKEN: 'hunter2',
    VMON_KUMA_URL: 'http://kuma.example:3001',
    VMON_KUMA_KEY: 'hunter3',
  };

  it('requires an explicit mode and hides values in errors', () => {
    expect(() => loadConfig({})).toThrow(/VMON_MODE/);
    for (const env of [
      { VMON_MODE: 'mock', VMON_PORT: 'hunter2' },
      { ...live, VMON_KUMA_URL: 'ftp://user:hunter2@host' },
      { ...live, VMON_KUMA_KEY: '' },
    ]) {
      let message = '';
      try {
        loadConfig(env);
      } catch (error) {
        message = String(error);
      }
      expect(message).toMatch(/Invalid configuration/);
      expect(message).not.toMatch(/hunter/);
    }
  });

  it('binds to loopback by default', () => {
    expect(loadConfig({ VMON_MODE: 'mock' })).toMatchObject({
      host: '127.0.0.1',
      port: 8080,
      live: null,
    });
  });

  it('takes Proxmox only with a complete token', () => {
    const proxmox = {
      VMON_PROXMOX_URL: 'http://pve.example:8006',
      VMON_PROXMOX_TOKEN: 'a@pve!b=c',
    };
    expect(loadConfig({ ...live, ...proxmox }).live?.proxmox?.token).toBe('a@pve!b=c');
    expect(loadConfig({ ...live, VMON_PROXMOX_URL: '' }).live?.proxmox).toBeNull();
    expect(() => loadConfig({ ...live, ...proxmox, VMON_PROXMOX_TOKEN: 'hunter2' })).toThrow(
      /^(?!.*hunter2).*VMON_PROXMOX_TOKEN/,
    );
  });

  it('reads the real sources', () => {
    expect(loadConfig(live).live?.pulse).toEqual({
      url: 'http://pulse.example:7655',
      token: 'hunter2',
    });
  });
});
