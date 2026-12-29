import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { parse, YAMLParseError } from 'yaml';

/** An app the agent may use, over MCP. */
export interface Tool {
	url: string;
	/** The environment variable that holds the key. Never the key itself. */
	key?: string;
	allow: string[];
}

/** What an agent's folder says. README.md describes the files. */
export interface Agent {
	folder: string;
	/** For the person who chooses an agent. The agent doesn't see it. */
	description?: string;
	runner: string;
	model: string;
	minutes: number;
	tools: Record<string, Tool>;
	/** The names of the skills it has. Each is a folder in skills/. */
	skills: string[];
	/** The skills in its folder that agent.yaml doesn't list. */
	otherSkills: string[];
}

/** Something the person who wrote the agent can fix. */
export class AgentProblem extends Error {}

const name = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function readAgent(folder: string): Agent {
	if (!existsSync(folder)) throw new AgentProblem(`There is no folder ${folder}`);
	onlyHas(folder, ['agent.yaml', 'instructions.md', 'skills'], 'the folder');
	if (!read(folder, 'instructions.md').trim()) throw new AgentProblem('instructions.md is empty');

	const file = 'agent.yaml';
	const known = ['description', 'runner', 'model', 'limits', 'tools', 'skills'];
	const sent = fields(yaml(read(folder, file), file), file, known);
	const limits = fields(sent.limits, 'limits', ['minutes']);
	const minutes = limits.minutes;
	if (typeof minutes !== 'number' || !(minutes > 0 && minutes <= 1440))
		throw new AgentProblem('limits.minutes must be a number above 0, up to 1440');

	const tools = Object.entries(fields(sent.tools ?? {}, 'tools'));
	const inFolder = readSkills(folder);
	const skills = sent.skills ?? [];
	if (!Array.isArray(skills)) throw new AgentProblem('skills must be a list of names');
	if (!skills.every((skill) => inFolder.includes(skill)))
		throw new AgentProblem('skills can only list the names of folders in skills/');
	const { description } = sent;
	return {
		folder,
		...(description !== undefined && { description: text(description, 'description') }),
		runner: word(sent.runner, 'runner'),
		model: word(sent.model, 'model'),
		minutes,
		tools: Object.fromEntries(tools.map(([id, tool]) => [id, readTool(id, tool)])),
		skills: inFolder.filter((skill) => skills.includes(skill)),
		otherSkills: inFolder.filter((skill) => !skills.includes(skill))
	};
}

function readTool(id: string, value: unknown): Tool {
	const at = `tools.${id}`;
	if (!name.test(id))
		throw new AgentProblem(`${at}: use lower case letters, numbers and single hyphens`);
	const { url, key, allow } = fields(value, at, ['url', 'key', 'allow']);
	const address = text(url, `${at}.url`);
	const parsed = URL.parse(address);
	// A runner could fill in a variable, and send it to that address.
	if (!parsed || !/^https?:$/.test(parsed.protocol) || parsed.href.includes('$'))
		throw new AgentProblem(`${at}.url must be an http or https address, without variables`);
	// Not repeated either: it may hold a real password.
	if (parsed.username || parsed.password)
		throw new AgentProblem(`${at}.url can't have a user name or password in it`);
	if (!Array.isArray(allow) || !allow.length)
		throw new AgentProblem(`${at}.allow must list at least one tool`);
	for (const tool of allow)
		// No patterns: every allowed tool is written out.
		if (typeof tool !== 'string' || !/^[\w-]+$/.test(tool))
			throw new AgentProblem(`${at}.allow must list names of tools, without patterns`);
	if (key === undefined) return { url: parsed.href, allow };
	if (typeof key !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(key))
		// The value isn't repeated: it may be a real key.
		throw new AgentProblem(`${at}.key must name an environment variable, such as MY_APP_KEY`);
	if (parsed.protocol === 'http:' && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(parsed.hostname))
		throw new AgentProblem(`${at}.url must use https, or the key could be read on the way`);
	return { url: parsed.href, key, allow };
}

function readSkills(folder: string): string[] {
	if (!list(folder, 'the folder').includes('skills')) return [];
	return list(join(folder, 'skills'), 'skills').map((skill) => {
		const at = `skills/${skill}`;
		onlyHas(join(folder, at), ['SKILL.md'], at);
		const [, top] = /^---\r?\n(.*?)\r?\n---\r?\n/s.exec(read(folder, `${at}/SKILL.md`)) ?? [];
		if (!top) throw new AgentProblem(`${at}/SKILL.md must start with a name and a description`);
		// Not allowed-tools or hooks: only agent.yaml decides what an agent may use.
		const about = fields(yaml(top, `${at}/SKILL.md`), `${at}/SKILL.md`, skillFields);
		if (!name.test(skill) || about.name !== skill)
			throw new AgentProblem(`${at}: the folder and the skill need the same lower case name`);
		text(about.description, `${at}/SKILL.md: description`);
		return skill;
	});
}

const skillFields = ['name', 'description', 'license', 'compatibility', 'metadata'];

/** The files in a folder of the agent, without the hidden ones. */
function list(folder: string, at: string): string[] {
	try {
		return readdirSync(folder).filter((file) => !file.startsWith('.'));
	} catch {
		throw new AgentProblem(`${at} is not a folder`);
	}
}

/** Anything that would be ignored is an error, so nobody counts on it. */
function onlyHas(folder: string, known: string[], at: string) {
	const other = list(folder, at).find((file) => !known.includes(file));
	if (other) throw new AgentProblem(`${at} has ${other}, but can only have ${known.join(', ')}`);
}

function read(folder: string, file: string): string {
	const path = join(folder, file);
	try {
		// A link in a downloaded folder could point at a private file.
		if (realpathSync(path) === join(realpathSync(folder), file)) return readFileSync(path, 'utf8');
	} catch {
		throw new AgentProblem(`${file} is missing or can't be read`);
	}
	throw new AgentProblem(`${file} must be in the folder itself, not a link`);
}

function yaml(source: string, at: string): unknown {
	try {
		return parse(source, { logLevel: 'error' });
	} catch (problem) {
		// The full message can quote the file, which may hold a pasted key.
		const { code, linePos } = problem instanceof YAMLParseError ? problem : {};
		const where = code ? ` (${code}, line ${linePos?.[0].line})` : '';
		throw new AgentProblem(`${at} is not valid YAML${where}`);
	}
}

function fields(value: unknown, at: string, known?: string[]): Record<string, unknown> {
	if (typeof value !== 'object' || value === null || Array.isArray(value))
		throw new AgentProblem(`${at} must have settings, written as "name: value"`);
	const other = known && Object.keys(value).find((field) => !known.includes(field));
	if (other)
		throw new AgentProblem(`${at} has ${other}, which fleet doesn't support. It has ${known}`);
	return value as Record<string, unknown>;
}

/** Text without spaces or line breaks, so it can't look like something else when it's shown. */
function word(value: unknown, at: string): string {
	const sent = text(value, at);
	if (!/^[\w.:/@[\]-]+$/.test(sent))
		throw new AgentProblem(`${at} can only have letters, numbers and . : / @ [ ] _ -`);
	return sent;
}

function text(value: unknown, at: string): string {
	if (typeof value !== 'string' || !value.trim()) throw new AgentProblem(`${at} must be text`);
	return value;
}
