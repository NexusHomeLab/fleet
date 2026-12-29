import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { Chats } from './chats.ts';
import { complete, folderWith, settings, useStandIn } from './testing.ts';

const env = { MY_APP_KEY: 'the-secret' };

function setUp(t: TestContext) {
	useStandIn(t);
	const inFolder = (name: string, files: Record<string, string>) =>
		Object.fromEntries(Object.entries(files).map(([file, text]) => [`${name}/${file}`, text]));
	const agents = folderWith(t, {
		...inFolder('helper', { ...complete, 'agent.yaml': `description: Helps\n${settings}` }),
		...inFolder('broken', { ...complete, 'agent.yaml': 'model: a' }),
		'.hidden/file': '',
		'notes.txt': ''
	});
	const data = folderWith(t, {});
	return { agents, data, chats: new Chats(agents, data, env) };
}

/** Waits until the last answer is as it should be. */
const until = (chats: Chats, id: string, ready: (last: any) => boolean) =>
	new Promise<any>((done) => {
		const check = () => {
			const last = chats.get(id).messages.at(-1);
			if (!ready(last)) return;
			stop();
			done(last);
		};
		const stop = chats.watch(id, check);
		setImmediate(check);
	});
const ended = (last: any) => last.state !== 'working';

test('lists the agents, and says what is wrong with one', (t) => {
	const { agents, data, chats } = setUp(t);
	const [broken, helper] = chats.agents();
	assert.match(broken.problem ?? '', /limits/);
	assert.deepEqual(helper, { name: 'helper', description: 'Helps' });
	assert.match(new Chats(agents, data, {}).agents()[1].problem ?? '', /set MY_APP_KEY/);
});

test('a chat goes on, also after a restart, and is private', async (t) => {
	const { agents, data, chats } = setUp(t);
	const { id } = chats.start('helper', `${'long '.repeat(20)}\nmore`);
	const first = await until(chats, id, ended);
	assert.equal(first.state, 'done');
	assert.deepEqual(
		first.parts.map((part: any) => part.state ?? part.text),
		['Let me ', 'done', 'refused', 'failed']
	);
	const file = join(data, id, 'chat.json');
	assert.equal(statSync(file).mode & 0o777, 0o600);
	assert.ok(!readFileSync(file, 'utf8').includes('the-secret'));

	const later = new Chats(agents, data, env);
	assert.equal(later.get(id).title.length, 60);
	later.send(id, 'second');
	await until(later, id, ended);
	assert.equal(later.get(id).messages.length, 4);
	assert.equal(later.get(id).session, 'session-1');
});

test('one turn at a time, which can be stopped', async (t) => {
	const { chats } = setUp(t);
	const { id } = chats.start('helper', 'work');
	assert.throws(() => chats.send(id, 'more'), /still answering/);
	await until(chats, id, (last) => last.parts.length === 4);
	await chats.stop(id);
	const last: any = chats.get(id).messages.at(-1);
	assert.deepEqual([last.state, last.problem], ['stopped', 'Stopped']);
	chats.send(id, 'again');
	assert.equal((await until(chats, id, ended)).state, 'done');
});

test('an answer that was cut off by a restart is marked', async (t) => {
	const { agents, data, chats } = setUp(t);
	const { id } = chats.start('helper', 'work');
	const last: any = new Chats(agents, data, env).get(id).messages.at(-1);
	assert.equal(last.state, 'stopped');
	await chats.stopAll();
});

test('explains a failure, a changed runner and what does not exist', async (t) => {
	const { agents, chats } = setUp(t);
	const { id } = chats.start('helper', 'crash');
	assert.match((await until(chats, id, ended)).problem, /It broke/);
	chats.get(id).runner = 'other';
	assert.throws(() => chats.send(id, 'hi'), /now runs with claude-code/);
	writeFileSync(join(agents, 'helper/agent.yaml'), 'model: a');
	assert.throws(() => chats.send(id, 'hi'), /limits/);
	assert.throws(() => chats.start('../helper', 'hi'), /no such agent/);
	assert.throws(() => chats.get('x'), /no such conversation/);
});

test('a conversation that cannot be read does not stop the others', async (t) => {
	const { agents, data, chats } = setUp(t);
	const { id } = chats.start('helper', 'hi');
	await until(chats, id, ended);
	mkdirSync(join(data, '00000000-0000-0000-0000-000000000000'));
	const broken = chats.start('helper', 'hi').id;
	await until(chats, broken, ended);
	writeFileSync(join(data, broken, 'chat.json'), '{}');
	assert.deepEqual(
		new Chats(agents, data, env).list().map((chat) => chat.id),
		[id]
	);
});

test('nothing is left of a chat that could not start', (t) => {
	const { data, chats } = setUp(t);
	t.mock.method(chats, 'send', () => {
		throw new Error('No');
	});
	assert.throws(() => chats.start('helper', 'hi'), /No/);
	assert.deepEqual([chats.list(), readdirSync(data)], [[], []]);
});

test('an answer that cannot be saved is still shown', async (t) => {
	const { data, chats } = setUp(t);
	t.mock.method(console, 'error', () => {});
	const { id } = chats.start('helper', 'work');
	rmSync(join(data, id), { recursive: true });
	await chats.stop(id);
	assert.equal((chats.get(id).messages.at(-1) as any).state, 'stopped');
});

test('a message that cannot be saved changes nothing', async (t) => {
	const { data, chats } = setUp(t);
	const { id } = chats.start('helper', 'hi');
	await until(chats, id, ended);
	rmSync(join(data, id), { recursive: true });
	assert.throws(() => chats.send(id, 'more'), /ENOENT/);
	assert.equal(chats.get(id).messages.length, 2);
});

test('deleting removes both copies, or neither', async (t) => {
	const { agents, data, chats } = setUp(t);
	const { id } = chats.start('helper', 'work');
	const locked = join(data, id, 'work/locked');
	writeFileSync(locked, '');
	await assert.rejects(chats.remove(id), /kept its copy/);
	assert.equal(new Chats(agents, data, env).list().length, 1);
	const other = chats.start('helper', 'hi');
	await chats.remove(other.id);
	assert.deepEqual(
		chats.list().map((chat) => chat.id),
		[id]
	);
	assert.throws(() => statSync(join(data, other.id)));
});
