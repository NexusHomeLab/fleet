import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AgentProblem, readAgent } from './agent.ts';
import { complete, folderWith, settings, skill } from './testing.ts';

test('reads a complete folder', (t) => {
	const folder = folderWith(t, { ...complete, '.git/config': '', 'skills/.DS_Store': '' });
	assert.deepEqual(readAgent(folder), {
		folder,
		runner: 'claude-code',
		model: 'some-model',
		minutes: 1,
		tools: { 'my-app': { url: 'http://localhost:1/mcp', key: 'MY_APP_KEY', allow: ['read_it'] } },
		skills: ['do-it'],
		otherSkills: []
	});
});

test('a skill is off until agent.yaml lists it', (t) => {
	const agent = readAgent(folderWith(t, { ...complete, ...change('skills: [do-it]', '') }));
	assert.deepEqual([agent.skills, agent.otherSkills], [[], ['do-it']]);
});

test('tools, keys and skills are optional', (t) => {
	const plain = 'runner: a\nmodel: b\nlimits: { minutes: 0.5 }';
	const agent = readAgent(folderWith(t, { 'agent.yaml': plain, 'instructions.md': 'Hi' }));
	assert.deepEqual([agent.tools, agent.skills], [{}, []]);
	const open = settings.replace('key: MY_APP_KEY, ', '');
	assert.equal(
		readAgent(folderWith(t, { ...complete, 'agent.yaml': open })).tools['my-app'].key,
		undefined
	);
});

const change = (from: string, to: string) => {
	assert.ok(settings.includes(from));
	return { 'agent.yaml': settings.replace(from, to) };
};

const problems: [string, Record<string, string>, RegExp][] = [
	['an unknown setting', { 'agent.yaml': `${settings}schedule: daily` }, /schedule.*support/],
	['an unknown limit', change('minutes: 1', 'minutes: 1, cost: 2'), /limits has cost/],
	['an unknown tool setting', change('key:', 'token:'), /tools.my-app has token/],
	['a setting written twice', { 'agent.yaml': `${settings}model: other` }, /DUPLICATE_KEY, line 8/],
	['a broken file', { 'agent.yaml': 'a: |pasted' }, /^agent.yaml [^|]+, line 1\)$/],
	['a broken reference', { 'agent.yaml': 'a: *pasted' }, /^agent.yaml is not valid YAML$/],
	['no settings', { 'agent.yaml': '' }, /must have settings/],
	['no model', change('model: some-model', ''), /model must be text/],
	['a model with a line break', change('some-model', '"a\\nb"'), /model can only have/],
	['no time limit', change('minutes: 1', ''), /limits.minutes/],
	['a time limit of zero', change('minutes: 1', 'minutes: 0'), /limits.minutes/],
	['a time limit without end', change('minutes: 1', 'minutes: .inf'), /limits.minutes/],
	['an address that is not on the web', change('http:', 'file:'), /url must be/],
	['a variable in the address', change('/mcp', '/${HOME}'), /url must be/],
	['an encoded variable in the address', change('localhost', '%24HOME.localhost'), /url must be/],
	['a password in the address', change('localhost', 'me:pass@localhost'), /user name or password/],
	['a key over plain http', change('localhost', 'example.com'), /must use https/],
	['a time limit of over a day', change('minutes: 1', 'minutes: 1441'), /limits.minutes/],
	['no allowed tools', change('[read_it]', '[]'), /at least one tool/],
	['a pattern of tools', change('[read_it]', "['*']"), /must list names/],
	['a tool with extra rules', change('[read_it]', "['read_it,Bash']"), /must list names/],
	['a name of an app that could be read as two', change('my-app', 'my__app'), /lower case/],
	['a skill that is not in the folder', change('[do-it]', '[do-it, review]'), /names of folders/],
	['skills that are not a list', change('[do-it]', 'do-it'), /must be a list/],
	['empty instructions', { 'instructions.md': ' \n' }, /instructions.md is empty/],
	['an unknown file', { 'hooks/hooks.json': '{}' }, /the folder has hooks/],
	['an extra file in a skill', { 'skills/do-it/run.sh': '' }, /skills\/do-it has run.sh/],
	['a file where a skill should be', { 'skills/notes.md': '' }, /is not a folder/],
	['a skill with another name', { 'skills/other/SKILL.md': skill }, /same lower case name/],
	[
		'a skill that allows itself tools',
		{ 'skills/do-it/SKILL.md': skill.replace('name:', 'allowed-tools: Bash\nname:') },
		/SKILL.md has allowed-tools/
	],
	['a skill without a start', { 'skills/do-it/SKILL.md': 'Do it.' }, /name and a description/],
	[
		'a skill without a description',
		{ 'skills/do-it/SKILL.md': '---\nname: do-it\n---\n' },
		/description must be text/
	]
];

for (const [title, files, message] of problems)
	test(`refuses ${title}`, (t) => {
		const folder = folderWith(t, { ...complete, ...files });
		assert.throws(() => readAgent(folder), check(message));
	});

test('refuses a missing folder or file', (t) => {
	assert.throws(() => readAgent('/no/such/folder'), check(/no folder/));
	const folder = folderWith(t, { 'agent.yaml': settings });
	assert.throws(() => readAgent(folder), check(/instructions.md is missing/));
});

test('refuses a link to another file', (t) => {
	const folder = folderWith(t, { 'agent.yaml': settings, 'private.txt': 'secret' });
	const agent = folderWith(t, { 'agent.yaml': settings });
	symlinkSync(join(folder, 'private.txt'), join(agent, 'instructions.md'));
	assert.throws(() => readAgent(agent), check(/not a link/));

	const skills = folderWith(t, { 'agent.yaml': settings, 'instructions.md': 'Hi' });
	symlinkSync(join(folderWith(t, complete), 'skills'), join(skills, 'skills'));
	assert.throws(() => readAgent(skills), check(/not a link/));
});

test('refuses a file named skills', (t) => {
	const files = { 'agent.yaml': settings, 'instructions.md': 'Hi', skills: '' };
	assert.throws(() => readAgent(folderWith(t, files)), check(/skills is not a folder/));
});

test('a key pasted into the file is refused, and not repeated', (t) => {
	const folder = folderWith(t, { ...complete, ...change('MY_APP_KEY', 'pasted-secret') });
	assert.throws(
		() => readAgent(folder),
		(problem: Error) => /must name/.test(problem.message) && !problem.message.includes('pasted')
	);
});

const check = (message: RegExp) => (problem: unknown) => {
	assert.ok(problem instanceof AgentProblem, String(problem));
	assert.match(problem.message, message);
	return true;
};
