import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { readAgent } from '../agent.ts';
import { type Progress, runAgent, runnerFor } from '../runner.ts';
import { complete, folderWith, settings, useStandIn } from '../testing.ts';

function run(
	t: TestContext,
	task: string,
	files: Record<string, string> = complete,
	options: Parameters<typeof runAgent>[2] = {}
) {
	useStandIn(t);
	process.env.ANTHROPIC_API_KEY = 'must not be passed on';
	process.env.MY_APP_KEY = 'the-secret';
	process.env.CLAUDE_CODE_OAUTH_TOKEN = 'the-login';
	return runAgent(readAgent(folderWith(t, files)), task, options);
}

test('starts Claude Code with only what the agent may use', async (t) => {
	const result = await run(t, '--help');
	const { task, args, env, cwd, files, skill } = JSON.parse(result.text);
	assert.equal(result.ok, true);
	assert.equal(task, '--help');
	for (const expected of [
		'--model=some-model',
		'--restricted',
		'--strict-mcp-config',
		'--tools=Skill',
		'--allowedTools=mcp__my-app__read_it,Skill(agent:do-it)',
		'--permission-mode=dontAsk',
		'--permission-prompts=none',
		'--settings={"disableAllHooks":true,"disableSkillShellExecution":true,"disableBundledSkills":true,"skillOverrides":{"plugin-authoring":"off"}}'
	])
		assert.ok(args.includes(expected), expected);
	assert.ok(args.some((arg: string) => /^--system-prompt-file=.*instructions\.md$/.test(arg)));
	assert.equal(skill, true);
	assert.deepEqual(files, ['skills']);
	assert.equal(existsSync(cwd), false, 'the temporary folder is removed');

	assert.ok(!args.join().includes('the-secret'));
	assert.ok(args.join().includes('Bearer ${FLEET_KEY_MY_APP}'));
	assert.equal(env.FLEET_KEY_MY_APP, 'the-secret');
	assert.deepEqual([env.ANTHROPIC_API_KEY, env.MY_APP_KEY], [undefined, undefined]);
	assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, 'the-login');
});

test('without skills or tools, nothing is available', async (t) => {
	const { 'instructions.md': instructions } = complete;
	const plain = settings.slice(0, settings.indexOf('tools:'));
	const { text } = await run(t, 'hi', { 'agent.yaml': plain, 'instructions.md': instructions });
	const { args } = JSON.parse(text);
	assert.ok(args.includes('--tools=') && args.includes('--allowedTools='));
	assert.ok(!args.some((arg: string) => arg.startsWith('--plugin-dir')));
});

test('a task is never a command of Claude Code', async (t) => {
	const { text } = await run(t, '/context');
	assert.equal(JSON.parse(text).task, 'Task: /context');
});

test('reports refusals and tokens', async (t) => {
	const { refused, tokens } = await run(t, 'hi');
	assert.deepEqual(refused, [
		{ app: 'my-app', name: 'write_it' },
		{ app: 'skill', name: 'x' }
	]);
	assert.deepEqual(tokens, { read: 111, cached: 10, written: 5 });
});

for (const [task, message] of [
	['error', /No such model/],
	['crash', /without an answer.*It broke/],
	['offline', /Can't connect to my-app \(failed\)/],
	['other', /my-app doesn't offer read_it/]
] as const)
	test(`fails when it should: ${task}`, async (t) => {
		const { ok, text } = await run(t, task);
		assert.equal(ok, false);
		assert.match(text, message);
	});

test('an app that is still connecting is not a failure', async (t) => {
	assert.equal((await run(t, 'slow')).ok, true);
});

test('stops at the time limit', { timeout: 20_000 }, async (t) => {
	const files = { ...complete, 'agent.yaml': settings.replace('minutes: 1', 'minutes: 0.01') };
	const { ok, text } = await run(t, 'hang', files);
	assert.equal(ok, false);
	assert.match(text, /longer than 0.01 minutes/);
});

test('continues a conversation in its own folder, with the agent as it is now', async (t) => {
	const folder = folderWith(t, { 'skills/skills/old/SKILL.md': '' });
	const conversation = { folder, onProgress: () => {} };
	const first = await run(t, 'hi', complete, { conversation });
	assert.equal(first.session, 'session-1');
	const { args, files } = JSON.parse(first.text);
	assert.ok(args.some((arg: string) => /^--session-id=[0-9a-f-]{36}$/.test(arg)));
	assert.ok(!args.includes('--no-session-persistence'));
	assert.deepEqual(files, ['skills']);
	assert.equal(existsSync(join(folder, 'skills/skills/old')), false);

	const next = await run(t, 'hi', complete, { conversation: { ...conversation, session: 'a' } });
	const { args: later } = JSON.parse(next.text);
	assert.ok(later.includes('--resume=a') && later.includes('--system-prompt-snapshot=off'));
	assert.ok(existsSync(folder));
});

test('reports what the agent does, and can be stopped and continued', async (t) => {
	const stop = new AbortController();
	const seen: Progress[] = [];
	const conversation = {
		folder: folderWith(t, {}),
		onProgress: (progress: Progress) => {
			if (seen.push(progress) === 7) stop.abort();
		}
	};
	const result = await run(t, 'work', complete, { conversation, stop: stop.signal });
	assert.deepEqual([result.ok, result.text, result.session], [false, 'Stopped', 'session-1']);
	assert.deepEqual(seen, [
		{ type: 'text', text: 'Let me ' },
		{ type: 'action', id: '1', app: 'my-app', name: 'read_it' },
		{ type: 'end', id: '1', state: 'done' },
		{ type: 'action', id: '2', app: 'my-app', name: 'write_it' },
		{ type: 'end', id: '2', state: 'failed' },
		{ type: 'action', id: '3', app: 'skill', name: 'do-it' },
		{ type: 'end', id: '3', state: 'failed' }
	]);

	seen.length = 0;
	await run(t, 'hi', complete, {
		conversation: { ...conversation, onProgress: (p) => seen.push(p) }
	});
	// The other refusal has no id, so it's only in the result.
	assert.deepEqual(seen.slice(7), [{ type: 'end', id: '2', state: 'refused' }]);
});

test('ends Claude Code when it ignores a stop, or when nobody can follow it', async (t) => {
	const conversation = { folder: folderWith(t, {}), onProgress: () => {} };
	const stop = new AbortController();
	setTimeout(() => stop.abort(), 500);
	const hanging = await run(t, 'hang', complete, { conversation, stop: stop.signal });
	assert.equal(hanging.text, 'Stopped');
	const onProgress = () => {
		throw new Error('Broken');
	};
	const { ok, text } = await run(t, 'work', complete, {
		conversation: { ...conversation, onProgress }
	});
	assert.deepEqual([ok, text], [false, 'Error: Broken']);
});

test('says when Claude Code has cleared the conversation', async (t) => {
	const conversation = { folder: folderWith(t, {}), session: 'a', onProgress: () => {} };
	const { ok, text } = await run(t, 'expired', complete, { conversation });
	assert.equal(ok, false);
	assert.match(text, /no longer has this conversation/);
});

test('forgets a conversation, and says when it could not', async (t) => {
	const folder = folderWith(t, {});
	await run(t, 'hi');
	const { forget } = runnerFor({ runner: 'claude-code' });
	await forget(folder);
	assert.ok(existsSync(join(folder, 'purged')));
	await forget(folder);
	await forget('/no/such/folder');
	const locked = folderWith(t, { locked: '' });
	await assert.rejects(forget(locked), /kept its copy: It is locked/);
});

test('needs a known runner and every key', async (t) => {
	const other = { ...complete, 'agent.yaml': settings.replace('claude-code', 'constructor') };
	const agent = readAgent(folderWith(t, other));
	assert.throws(() => runAgent(agent, 'hi', {}, {}), /runner must be one of: claude-code/);
	const keyless = readAgent(folderWith(t, complete));
	assert.throws(() => runAgent(keyless, 'hi', {}, {}), /set MY_APP_KEY/);
});
