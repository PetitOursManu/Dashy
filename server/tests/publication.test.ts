import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { MongoMemoryServer } from 'mongodb-memory-server';

const admin = { email: 'publisher@example.test', password: 'PublishTest123!' };
const member = { email: 'reader@example.test', password: 'ReaderTest123!' };
let mongo: MongoMemoryServer;
let server: Server;
let data: string;
let base: string;
let disconnect: () => Promise<void>;
let adminCookie: string;

before(async () => {
  mongo = await MongoMemoryServer.create();
  data = await fs.mkdtemp(path.join(os.tmpdir(), 'dashy-publication-'));
  Object.assign(process.env, {
    NODE_ENV: 'test',
    APP_ORIGIN: 'https://portal.example.test',
    APP_CONTENT_ORIGIN: 'https://apps.content.test',
    MONGO_URI: mongo.getUri('publication'),
    JWT_SECRET: 'publication-test-signing-secret',
    ENCRYPTION_KEY: 'f'.repeat(64),
    DATA_DIR: data,
    ADMIN_EMAIL: admin.email,
    ADMIN_PASSWORD: admin.password,
  });
  const { connectDb, disconnectDb } = await import('../src/config/db.js');
  const { seedAdmin } = await import('../src/services/seed.js');
  const { createApp } = await import('../src/app.js');
  disconnect = disconnectDb;
  await connectDb();
  await seedAdmin();
  server = createApp().listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const response = await json('/api/auth/login', admin);
  assert.equal(response.status, 200);
  adminCookie = response.headers.getSetCookie()[0].split(';')[0];
});

after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  await disconnect?.();
  await mongo?.stop();
  if (data) await fs.rm(data, { recursive: true, force: true });
});

function json(endpoint: string, body: unknown, cookie?: string, method = 'POST') {
  return fetch(base + endpoint, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
    redirect: 'manual',
  });
}

function content(url: URL, cookie?: string) {
  return new Promise<Response>((resolve, reject) => {
    // Exercise the reverse proxy contract. fetch sends the loopback Host instead.
    const req = request(base + url.pathname + url.search, {
      headers: { Host: url.host, ...(cookie ? { Cookie: cookie } : {}) },
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => {
        const headers = new Headers();
        for (let i = 0; i < res.rawHeaders.length; i += 2) {
          headers.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
        }
        resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers }));
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function upload(endpoint: string, bundle: Buffer, name = 'app.zip') {
  const form = new FormData();
  form.set('content', new Blob([new Uint8Array(bundle)]), name);
  return fetch(base + endpoint, { method: 'POST', headers: { Cookie: adminCookie }, body: form });
}

test('prepare and publish a private ZIP on an isolated origin, preserving the portal URL', async () => {
  const zip = new AdmZip();
  zip.addFile('bundle/index.html', Buffer.from('<h1>Version one</h1><script src="app.js"></script>'));
  zip.addFile('bundle/app.js', Buffer.from('console.log("v1");'));
  const prepared = await upload('/api/apps/drafts', zip.toBuffer());
  assert.equal(prepared.status, 201);
  const draft = await prepared.json();
  const list = () => fetch(base + '/api/apps', { headers: { Cookie: adminCookie } }).then((res) => res.json());
  assert.equal((await list()).apps.length, 0);
  assert.equal((await list()).canPreview, true);

  const draftOpen = await fetch(base + draft.url, { headers: { Cookie: adminCookie }, redirect: 'manual' });
  const ticket = new URL(draftOpen.headers.get('location')!);
  assert.equal(ticket.hostname, `${draft.draftId}.apps.content.test`);
  assert.equal(draftOpen.status, 303);
  const authorizedPreview = await content(ticket);
  const previewCookie = authorizedPreview.headers.getSetCookie()[0].split(';')[0];
  assert.match(previewCookie, /^__Host-dashy_content=/);
  const previewRoot = new URL(authorizedPreview.headers.get('location')!);
  assert.equal(previewRoot.search, '');
  const previewEntry = await content(previewRoot, previewCookie);
  const previewPage = new URL(previewEntry.headers.get('location')!);
  assert.match(await (await content(previewPage, previewCookie)).text(), /Version one/);
  assert.match(await (await content(new URL('app.js', previewPage), previewCookie)).text(), /v1/);

  const form = new FormData();
  form.set('name', 'Example publication');
  form.set('draftId', draft.draftId);
  const published = await fetch(base + '/api/apps', {
    method: 'POST',
    headers: { Cookie: adminCookie },
    body: form,
  });
  assert.equal(published.status, 201);
  const { app } = await published.json();
  assert.equal((await content(previewPage, previewCookie)).status, 404);
  const appOpen = await fetch(base + app.url, { headers: { Cookie: adminCookie }, redirect: 'manual' });
  assert.equal(appOpen.status, 303);
  const appTicket = new URL(appOpen.headers.get('location')!);
  assert.notEqual(appTicket.hostname, ticket.hostname);
  assert.equal((await content(new URL('/', appTicket), adminCookie)).status, 401);
  const wrongHost = new URL(appTicket);
  wrongHost.host = ticket.host;
  assert.equal((await content(wrongHost)).status, 401);
  const opened = await content(appTicket);
  assert.equal(opened.status, 303);
  const root = new URL(opened.headers.get('location')!);
  const appCookie = opened.headers.getSetCookie()[0].split(';')[0];
  const entry = new URL((await content(root, appCookie)).headers.get('location')!);
  assert.match(await (await content(entry, appCookie)).text(), /Version one/);
  assert.equal((await content(new URL('/api/auth/me', root), adminCookie)).status, 401);

  const malformed = new AdmZip();
  malformed.addFile('readme.txt', Buffer.from('missing HTML'));
  assert.equal((await upload(`/api/apps/${app.id}/content`, malformed.toBuffer())).status, 422);
  assert.match(await (await content(entry, appCookie)).text(), /Version one/);

  const changed = await upload(`/api/apps/${app.id}/content`, Buffer.from('<h1>Version two</h1>'), 'index.html');
  assert.equal(changed.status, 200);
  const { app: versionTwo } = await changed.json();
  assert.equal(versionTwo.url, app.url);
  assert.match(await (await content(root, appCookie)).text(), /Version two/);
  assert.equal((await json(`/api/apps/${app.id}/versions/${versionTwo.versions[0].vid}/rollback`, {}, adminCookie)).status, 200);
  assert.match(await (await content(entry, appCookie)).text(), /Version one/);

  const shared = await json(`/api/apps/${app.id}/share`, { password: 'preview-only' }, adminCookie);
  const { app: { share } } = await shared.json();
  const shareOpen = await fetch(base + share.url, { redirect: 'manual' });
  assert.equal(shareOpen.status, 307);
  const shareUrl = new URL(shareOpen.headers.get('location')!);
  assert.equal(shareUrl.host, root.host);
  assert.match(await (await content(shareUrl)).text(), /password-protected/);

  const created = await json('/api/users', { ...member, role: 'user', allowedApps: [] }, adminCookie);
  assert.equal(created.status, 201);
  const { user } = await created.json();
  const groupData = { name: 'Support', members: [user.id], apps: [app.id] };
  const groupResponse = await json('/api/groups', groupData, adminCookie);
  assert.equal(groupResponse.status, 201);
  const { group } = await groupResponse.json();
  const memberLogin = await json('/api/auth/login', member);
  const memberCookie = memberLogin.headers.getSetCookie()[0].split(';')[0];
  assert.equal((await json('/api/groups', groupData, memberCookie)).status, 403);
  const memberDirectRoute = `/api/users/${user.id}/tools/${app.id}`;
  const groupToolRoute = `/api/groups/${group.id}/tools/${app.id}`;
  assert.equal((await json(memberDirectRoute, { enabled: true }, memberCookie, 'PUT')).status, 403);
  assert.equal((await json(groupToolRoute, { enabled: false }, adminCookie, 'PUT')).status, 200);
  const requested = await json('/api/requests', { kind: 'idea', purpose: 'access', message: 'I need access to the publication.' }, memberCookie);
  assert.equal(requested.status, 201);
  const { request: accessRequest } = await requested.json();
  assert.equal(accessRequest.kind, 'idea');
  assert.equal(accessRequest.purpose, 'access');
  const deliveryRoute = `/api/requests/${accessRequest.id}/delivery`;
  assert.equal((await json(deliveryRoute, { toolId: app.id }, memberCookie, 'PUT')).status, 403);
  const delivered = await json(deliveryRoute, { toolId: app.id }, adminCookie, 'PUT');
  assert.equal(delivered.status, 200);
  const { request: resolution } = await delivered.json();
  assert.equal(resolution.toolId, app.id);
  assert.equal(resolution.status, 'resolved');
  const { apps: deliveredTools } = await fetch(base + '/api/apps', { headers: { Cookie: memberCookie } }).then((res) => res.json());
  assert.equal(deliveredTools[0].id, app.id);
  const { requests: toolRequests } = await fetch(base + `/api/requests/admin?status=all&toolId=${app.id}`, {
    headers: { Cookie: adminCookie },
  }).then((res) => res.json());
  assert.equal(toolRequests[0].id, accessRequest.id);
  assert.equal((await json(deliveryRoute, { toolId: app.id }, adminCookie, 'PUT')).status, 200);
  assert.equal((await json(memberDirectRoute, { enabled: false }, adminCookie, 'PUT')).status, 200);
  assert.equal((await json(groupToolRoute, { enabled: true }, adminCookie, 'PUT')).status, 200);
  const { users } = await fetch(base + '/api/users', { headers: { Cookie: adminCookie } }).then((res) => res.json());
  const memberView = users.find((account: { id: string }) => account.id === user.id);
  assert.deepEqual(memberView.allowedApps, []);
  assert.deepEqual(memberView.toolGroups, [{ id: group.id, name: group.name, apps: [app.id] }]);
  const memberList = () => fetch(base + '/api/apps', { headers: { Cookie: memberCookie } }).then((res) => res.json());
  assert.equal((await memberList()).apps[0].id, app.id);
  const mobileLogin = await json('/api/mobile/v1/auth/login', member);
  const { token: mobileToken } = await mobileLogin.json();
  const mobileSync = () => fetch(base + '/api/mobile/v1/sync', {
    headers: { Authorization: `Bearer ${mobileToken}` },
  }).then((res) => res.json());
  assert.equal((await mobileSync()).apps[0].id, app.id);
  const memberOpen = await fetch(base + app.url, { headers: { Cookie: memberCookie }, redirect: 'manual' });
  assert.equal(memberOpen.status, 303);
  const memberHandoff = await content(new URL(memberOpen.headers.get('location')!));
  const memberContentCookie = memberHandoff.headers.getSetCookie()[0].split(';')[0];
  assert.equal((await content(entry, memberContentCookie)).status, 200);
  assert.equal((await json(`/api/groups/${group.id}`, { ...groupData, members: [] }, adminCookie, 'PUT')).status, 200);
  assert.equal((await memberList()).apps.length, 0);
  assert.equal((await mobileSync()).apps.length, 0);
  assert.equal((await content(new URL('app.js', entry), memberContentCookie)).status, 403);
  assert.equal((await json(`/api/users/${user.id}`, { allowedApps: [app.id] }, adminCookie, 'PATCH')).status, 200);
  assert.equal((await content(entry, memberContentCookie)).status, 200);
  assert.equal((await json(`/api/users/${user.id}`, { allowedApps: [] }, adminCookie, 'PATCH')).status, 200);
  assert.equal((await content(entry, memberContentCookie)).status, 403);

  assert.equal((await json(`/api/groups/${group.id}`, groupData, adminCookie, 'PUT')).status, 200);
  const { User } = await import('../src/models/User.js');
  const { disableBoardUser } = await import('../src/services/kosmyBoard/users.js');
  await User.updateOne({ _id: user.id }, { kosmySub: 'board-reader' });
  assert.equal((await memberList()).apps.length, 0);
  assert.equal((await content(entry, memberContentCookie)).status, 403);
  await User.updateOne({ _id: user.id }, { $set: { allowedApps: [app.id] } });
  assert.equal((await content(entry, memberContentCookie)).status, 200);
  assert.equal(await disableBoardUser('board-reader', 'board-admin'), true);
  assert.equal((await content(entry, memberContentCookie)).status, 401);
});
