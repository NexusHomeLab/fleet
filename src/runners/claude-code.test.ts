import assert from 'node:assert/strict';
import { chmodSync, existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { readAgent } from '../agent.ts';
import { runAgent } from '../runner.ts';
import { complete, folderWith, settings } from '../testing.ts';

/*
 * A stand-in for Claude Code. Its answer is what it was started with, and the task says how it behaves.
 * That Claude Code itself enforces these arguments has to be tried by hand: see README.md.
 */
const standIn = `#!${process.execPath}
import { existsSync, readdirSync, readFileSync } from 'node:fs';
const say = (message) => console.log(JSON.stringify(message));
const task = readFileSync(0, 'utf8');
if (task === 'crash') { console.error('It broke'); process.exit(3); }
if (task === 'hang') setInterval(() => {}, 1000);
else {
	const status = { offline: 'failed', slow: 'pending' }[task] ?? 'connected';
	const tools = task === 'other' || task === 'slow' ? [] : ['mcp__my-app__read_it'];
	console.log('not a message');
	say({ type: 'system', subtype: 'init', tools, mcp_servers: [{ name: 'my-app', status }] });
	const skill = process.argv.find((a) => a.startsWith('--plugin-dir='))?.slice(13);
	const started = { task, args: process.argv.slice(2), env: process.env, cwd: process.cwd(),
		files: readdirSync('.'), skill: skill && existsSync(skill + '/skills/do-it/SKILL.md') };
	say({ type: 'result', subtype: 'success', is_error: task === 'error',
		result: task === 'error' ? 'No such model' : JSON.stringify(started),
		permission_denials: [{ tool_name: 'mcp__my-app__write_it' }, { tool_name: 'Skill', tool_input: { skill: 'x' } }],
		usage: { input_tokens: 1, cache_read_input_tokens: 10, cache_creation_input_tokens: 100, output_tokens: 5 } });
}
`;

function run(t: TestContext, task: string, files: Record<string, string> = complete) {
	const bin = folderWith(t, { claude: standIn, 'package.json': '{ "type": "module" }' });
	chmodSync(join(bin, 'claude'), 0o755);
	const before = { ...process.env };
	t.after(() => {
		process.env = before;
	});
	process.env.PATH = bin + delimiter + before.PATH;
	process.env.ANTHROPIC_API_KEY = 'must not be passed on';
	process.env.MY_APP_KEY = 'the-secret';
	return runAgent(readAgent(folderWith(t, files)), task);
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
	assert.deepEqual(refused, ['mcp__my-app__write_it', 'Skill x']);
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

test('needs a known runner and every key', async (t) => {
	const other = { ...complete, 'agent.yaml': settings.replace('claude-code', 'constructor') };
	const agent = readAgent(folderWith(t, other));
	assert.throws(() => runAgent(agent, 'hi', {}), /runner must be one of: claude-code/);
	const keyless = readAgent(folderWith(t, complete));
	assert.throws(() => runAgent(keyless, 'hi', {}), /set MY_APP_KEY/);
});
