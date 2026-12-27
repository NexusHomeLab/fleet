import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { test } from 'node:test';

// .gitignore doesn't stop `git add --force`.
test('no agent is committed to this repo', () => {
	const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0');
	const agents = files.filter(
		(file) =>
			/^(agent\.ya?ml|instructions\.md|skill\.md)$/i.test(basename(file)) ||
			file.startsWith('agents/')
	);
	assert.deepEqual(agents, []);
});
