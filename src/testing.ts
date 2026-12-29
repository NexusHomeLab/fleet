import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import type { TestContext } from 'node:test';

/** Writes files to a temporary folder, which is removed after the test. */
export function folderWith(t: TestContext, files: Record<string, string>): string {
	const folder = mkdtempSync(join(tmpdir(), 'fleet-test-'));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	for (const [file, content] of Object.entries(files)) {
		mkdirSync(dirname(join(folder, file)), { recursive: true });
		writeFileSync(join(folder, file), content);
	}
	return folder;
}

export const settings = `
runner: claude-code
model: some-model
limits: { minutes: 1 }
tools:
  my-app: { url: 'http://localhost:1/mcp', key: MY_APP_KEY, allow: [read_it] }
skills: [do-it]
`;

export const skill = '---\nname: do-it\ndescription: How to do it.\n---\n\nDo it.\n';

export const complete = {
	'agent.yaml': settings,
	'instructions.md': 'Be brief.',
	'skills/do-it/SKILL.md': skill
};

/*
 * A stand-in for Claude Code. Its answer is what it was started with, and the task says how it behaves.
 * That Claude Code itself enforces these arguments has to be tried by hand: see README.md.
 */
const standIn = `#!${process.execPath}
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
const say = (message) => console.log(JSON.stringify(message));
if (process.argv[2] === 'purge') {
	const folder = process.argv[3];
	if (!existsSync(folder) || existsSync(folder + '/purged')) { console.error('No Claude Code project data found for ' + folder); process.exit(1); }
	if (existsSync(folder + '/locked')) { console.error('It is locked'); process.exit(1); }
	writeFileSync(folder + '/purged', ''); process.exit();
}
const task = readFileSync(0, 'utf8');
if (task === 'expired') { console.error('No conversation found with session ID: 1'); process.exit(1); }
if (task === 'crash') { console.error('It broke'); process.exit(3); }
if (task === 'hang') { process.on('SIGINT', () => {}); setInterval(() => {}, 1000); }
else {
	const status = { offline: 'failed', slow: 'pending' }[task] ?? 'connected';
	const tools = task === 'other' || task === 'slow' ? [] : ['mcp__my-app__read_it'];
	console.log('not a message');
	say({ type: 'system', subtype: 'init', session_id: 'session-1', tools, mcp_servers: [{ name: 'my-app', status }] });
	say({ type: 'stream_event', event: { delta: { type: 'text_delta', text: 'Let me ' } } });
	const use = (id, name, input) => say({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
	const end = (id, is_error) => say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error }] } });
	use('1', 'mcp__my-app__read_it', {}); end('1');
	use('2', 'mcp__my-app__write_it', {}); end('2', true);
	use('3', 'Skill', { skill: 'agent:do-it' }); end('3', true);
	if (task === 'work') setInterval(() => {}, 1000);
	else finish();
}
function finish() {
	const skill = process.argv.find((a) => a.startsWith('--plugin-dir='))?.slice(13);
	const started = { task, args: process.argv.slice(2), env: process.env, cwd: process.cwd(),
		files: readdirSync('.'), skill: skill && existsSync(skill + '/skills/do-it/SKILL.md') };
	say({ type: 'result', subtype: 'success', is_error: task === 'error',
		result: task === 'error' ? 'No such model' : JSON.stringify(started),
		permission_denials: [{ tool_name: 'mcp__my-app__write_it', tool_use_id: '2' }, { tool_name: 'Skill', tool_input: { skill: 'x' } }],
		usage: { input_tokens: 1, cache_read_input_tokens: 10, cache_creation_input_tokens: 100, output_tokens: 5 } });
}
`;

/** Puts the stand-in where Claude Code would be, for one test. */
export function useStandIn(t: TestContext) {
	const bin = folderWith(t, { claude: standIn, 'package.json': '{ "type": "module" }' });
	chmodSync(join(bin, 'claude'), 0o755);
	const before = { ...process.env };
	t.after(() => {
		process.env = before;
	});
	process.env.PATH = bin + delimiter + before.PATH;
}
