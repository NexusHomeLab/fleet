import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { complete, folderWith, settings } from './testing.ts';

const cli = (...args: string[]) =>
	spawnSync(process.execPath, [join(import.meta.dirname, 'cli.ts'), ...args], { encoding: 'utf8' });

test('check shows what an agent may use, without private parts of an address', (t) => {
	const yaml = settings.replace('/mcp', '/mcp?token=private#private');
	const { status, stdout } = cli('check', folderWith(t, { ...complete, 'agent.yaml': yaml }));
	assert.equal(status, 0);
	assert.match(stdout, /my-app: read_it\n    at http:\/\/localhost:1\/mcp…, gets MY_APP_KEY/);
	assert.doesNotMatch(stdout, /private/);
});

test('check shows which skills are on and off', (t) => {
	const other = complete['skills/do-it/SKILL.md'].replace('do-it', 'other');
	const { stdout } = cli('check', folderWith(t, { ...complete, 'skills/other/SKILL.md': other }));
	assert.match(stdout, /skills: do-it\n  skills that are off: other\n/);
});

test('a problem is explained without control characters, and fails', (t) => {
	const { status, stderr } = cli('check', folderWith(t, { ...complete, 'a\x1b[2J\u202Eb': '' }));
	assert.equal(status, 1);
	assert.match(stderr, /^the folder has a\uFFFD\[2J\uFFFDb, but/);
});

test('anything else explains how to use it', () => {
	const { status, stderr } = cli();
	assert.equal(status, 2);
	assert.match(stderr, /Usage/);
});
