import assert from 'node:assert/strict';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type TestContext, test } from 'node:test';
import { Chats } from './chats.ts';
import { runnerFor } from './runner.ts';
import { type Remote, serve } from './server.ts';
import { complete, folderWith, useStandIn } from './testing.ts';

async function setUp(t: TestContext, remote?: Remote) {
	useStandIn(t);
	const agents = folderWith(
		t,
		Object.fromEntries(Object.entries(complete).map(([file, text]) => [`helper/${file}`, text]))
	);
	const chats = new Chats(agents, folderWith(t, {}), { MY_APP_KEY: 'the-secret' });
	const server = await serve(chats, 0, remote);
	t.after(async () => {
		await chats.stopAll();
		server.closeAllConnections();
		server.close();
	});
	const { port, address } = server.address() as AddressInfo;
	assert.equal(address, '127.0.0.1');
	await assert.rejects(serve(chats, port), /already open/);
	const host = `localhost:${port}`;
	/** With `node:http`, because `fetch` doesn't let a test choose the host. */
	const call = (method: string, path: string, body?: unknown, headers = {}) =>
		new Promise<{ status?: number; json: any; headers: any }>((done, failed) => {
			const own = { host, origin: `http://${host}`, 'content-type': 'application/json' };
			const options = { port, host: '127.0.0.1', method, path, headers: { ...own, ...headers } };
			const sent = request(options, async (response) => {
				let text = '';
				for await (const part of response) text += part;
				done({ status: response.statusCode, json: JSON.parse(text), headers: response.headers });
			});
			sent.on('error', failed).end(typeof body === 'string' ? body : JSON.stringify(body));
		});
	return { call, host, chats };
}

/** Reads events until one is as it should be. */
async function events(host: string, id: string, ready: (event: any) => boolean) {
	const seen: any[] = [];
	const { body } = await fetch(`http://${host}/api/chats/${id}/events`);
	let text = '';
	for await (const part of body!.pipeThrough(new TextDecoderStream())) {
		text += part;
		const blocks = text.split('\n\n');
		text = blocks.pop() ?? '';
		for (const block of blocks)
			seen.push(JSON.parse(block.slice(block.indexOf('data:') + 5) || '{}'));
		if (seen.some(ready)) break;
	}
	return seen;
}
const state = (event: any) => event.messages?.at(-1).state;

test('starts, follows, continues and deletes a chat', async (t) => {
	const { call, host } = await setUp(t);
	const { json, status } = await call('POST', '/api/chats', { agent: 'helper', text: 'hi' });
	assert.equal(status, 200);
	const [first] = await events(host, json.id, (event) => state(event) === 'done');
	assert.deepEqual([first.agent, first.title, first.from], ['helper', 'hi', 0]);

	await call('POST', `/api/chats/${json.id}/messages`, { text: 'work' });
	const busy = await call('POST', `/api/chats/${json.id}/messages`, { text: 'more' });
	assert.deepEqual([busy.status, busy.json.message], [400, 'The agent is still answering']);
	assert.equal((await call('GET', '/api/home')).json.chats[0].working, true);
	const following = events(host, json.id, (event) => state(event) === 'stopped');
	await call('POST', `/api/chats/${json.id}/stop`, {});
	const seen = await following;
	assert.equal(seen[0].messages.length, 4, 'a page that comes back gets everything');

	const home = (await call('GET', '/api/home')).json;
	assert.equal(home.agents[0].name, 'helper');
	assert.deepEqual([home.chats[0].title, home.chats[0].working], ['hi', false]);
	assert.equal((await call('DELETE', `/api/chats/${json.id}`)).status, 200);
	assert.deepEqual((await call('GET', '/api/home')).json.chats, []);
});

test('a page is told when its chat is deleted', async (t) => {
	const { call, host } = await setUp(t);
	const { id } = (await call('POST', '/api/chats', { agent: 'helper', text: 'hi' })).json;
	const following = events(host, id, (event) => !event.messages);
	await call('DELETE', `/api/chats/${id}`);
	assert.deepEqual((await following).at(-1), {});
});

test('a chat that could not be deleted stays', async (t) => {
	const { call, chats } = await setUp(t);
	const { id } = (await call('POST', '/api/chats', { agent: 'helper', text: 'hi' })).json;
	t.mock.method(runnerFor({ runner: 'claude-code' }), 'forget', () => Promise.reject(Error('No')));
	const { status, json } = await call('DELETE', `/api/chats/${id}`);
	assert.deepEqual([status, json.message, chats.list().length], [400, 'No', 1]);
	assert.throws(() => new Chats('/no/such/folder', '/no/such/data'), /no folder/);
});

test('refuses other websites and names', async (t) => {
	const { call, chats } = await setUp(t);
	const start = { agent: 'helper', text: 'hi' };
	for (const [headers, status] of [
		[{ host: 'evil.example' }, 403],
		[{ origin: 'https://evil.example' }, 403],
		[{ origin: 'null' }, 403],
		[{ 'content-type': 'text/plain' }, 415]
	] as const)
		assert.equal((await call('POST', '/api/chats', start, headers)).status, status);
	assert.equal((await call('GET', '/api/home', undefined, { host: 'evil.example' })).status, 403);
	assert.deepEqual(chats.list(), []);
	const { headers } = await call('GET', '/api/home');
	assert.match(headers['content-security-policy'], /default-src 'none'.*frame-ancestors 'none'/);
	assert.equal(headers['access-control-allow-origin'], undefined);
	assert.equal(headers['x-dns-prefetch-control'], 'off');
});

test('lets in one person from other devices', async (t) => {
	const start = { agent: 'helper', text: 'hi' };
	const origin = 'https://my-server.example.ts.net:8443';
	const host = new URL(origin).host;
	const device = {
		host,
		origin,
		'x-forwarded-host': host,
		'tailscale-user-login': 'Me@example.com'
	};
	const { call } = await setUp(t, { origin, user: 'me@example.com' });
	assert.equal((await call('POST', '/api/chats', start, device)).status, 200);
	assert.equal((await call('GET', '/api/home')).status, 200, 'this computer needs no login');
	for (const wrong of [
		{ 'tailscale-user-login': 'other@example.com' },
		// A device with a tag, or someone from the internet.
		{ 'tailscale-user-login': [] },
		{ host: 'evil.example' },
		{ origin: 'https://evil.example' }
	])
		assert.equal((await call('POST', '/api/chats', start, { ...device, ...wrong })).status, 403);

	const local = await setUp(t);
	assert.equal((await local.call('GET', '/api/home', undefined, device)).status, 403);
	// Another device that says it's this computer.
	const pretending = { ...device, host: local.host, 'x-forwarded-host': local.host };
	assert.equal((await local.call('GET', '/api/home', undefined, pretending)).status, 403);
});

test('in a container, listens on the address that Docker can reach', async (t) => {
	const { chats } = await setUp(t);
	const server = await serve(chats, 0, undefined, '0.0.0.0');
	t.after(() => server.close());
	assert.equal((server.address() as AddressInfo).address, '0.0.0.0');
});

test('serves the page and nothing else', async (t) => {
	const { host } = await setUp(t);
	const page = await (await fetch(`http://${host}/`)).text();
	for (const [, address] of page.matchAll(/(?:src|href)="(\/[^"]+)"/g))
		assert.equal((await fetch(`http://${host}${address}`)).status, 200, address);
	// From page/, where app.js loads it.
	for (const name of ['markdown', 'messages']) {
		const script = await fetch(`http://${host}/${name}.js`);
		assert.deepEqual([script.status, script.headers.get('content-type')], [200, 'text/javascript']);
	}
	for (const address of ['/package.json', '/../package.json', '/%2e%2e/package.json'])
		assert.equal((await fetch(`http://${host}${address}`)).status, 404, address);
});

test('explains what it cannot do', async (t) => {
	const { call } = await setUp(t);
	for (const [method, path, body, status] of [
		['GET', '/api/nothing', undefined, 404],
		['GET', '/api/chats/x/events', undefined, 400],
		['POST', '/api/chats', { agent: '../helper', text: 'hi' }, 400],
		['POST', '/api/chats', { agent: 'helper', text: ' ' }, 400],
		['POST', '/api/chats', 'null', 400],
		['POST', '/api/chats', '{', 400],
		['POST', '/api/chats', { agent: 'helper', text: 'x'.repeat(100_001) }, 413]
	] as const) {
		const { json, ...answer } = await call(method, path, body);
		assert.equal(answer.status, status, path);
		assert.ok(json.message);
	}
});
