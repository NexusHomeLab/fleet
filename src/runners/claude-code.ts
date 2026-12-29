import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { Agent } from '../agent.ts';
import type { Result, Runner } from '../runner.ts';

/*
 * Runs an agent with Claude Code, using the login on this computer.
 * https://code.claude.com/docs/en/headless
 */

/** The parts of Claude Code's messages that are used here. */
interface Message {
	type: string;
	subtype?: string;
	tools?: string[];
	mcp_servers?: { name: string; status: string }[];
	is_error?: boolean;
	result?: string;
	permission_denials?: { tool_name: string; tool_input?: { skill?: string } }[];
	usage?: Record<string, number>;
}

export const claudeCode: Runner = async (agent, task, { keys, signal }) => {
	const work = mkdtempSync(join(tmpdir(), 'fleet-'));
	try {
		if (agent.skills.length) copySkills(agent, work);
		return await run(agent, task, { work, keys, signal });
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
};

const variable = (tool: string) => `FLEET_KEY_${tool.toUpperCase().replaceAll('-', '_')}`;

function argumentsFor(agent: Agent, work: string): string[] {
	const servers = Object.entries(agent.tools).map(([id, { url, key }]) => {
		// Claude Code fills in the variable, so the key isn't in the arguments.
		const headers = key ? { Authorization: `Bearer \${${variable(id)}}` } : {};
		return [id, { type: 'http', url, headers }];
	});
	const allowed = [
		...Object.entries(agent.tools).flatMap(([id, { allow }]) => allow.map((t) => toolName(id, t))),
		...agent.skills.map((skill) => `Skill(agent:${skill})`)
	];
	return [
		'--print',
		'--verbose',
		'--output-format=stream-json',
		'--no-session-persistence',
		`--model=${agent.model}`,
		`--system-prompt-file=${resolve(agent.folder, 'instructions.md')}`,
		// Nothing from this computer's own settings and connected apps.
		'--restricted',
		'--strict-mcp-config',
		`--mcp-config=${JSON.stringify({ mcpServers: Object.fromEntries(servers) })}`,
		// No shell, files or web, and a refusal for everything that isn't allowed.
		`--tools=${agent.skills.length ? 'Skill' : ''}`,
		`--allowedTools=${allowed.join(',')}`,
		'--permission-mode=dontAsk',
		'--permission-prompts=none',
		`--settings=${JSON.stringify({
			disableAllHooks: true,
			// A skill's text could otherwise run commands.
			disableSkillShellExecution: true,
			// Allowing only the agent's skills isn't enough: some of Claude Code's own load without being allowed.
			disableBundledSkills: true,
			// This one isn't covered by the setting above.
			skillOverrides: { 'plugin-authoring': 'off' }
		})}`,
		...(agent.skills.length ? [`--plugin-dir=${join(work, 'skills')}`] : [])
	];
}

const toolName = (id: string, tool: string) => `mcp__${id}__${tool}`;

/** Claude Code reads skills from a plugin. The plugin's name comes before the skill's. */
function copySkills(agent: Agent, work: string) {
	const plugin = join(work, 'skills');
	mkdirSync(join(plugin, '.claude-plugin'), { recursive: true });
	writeFileSync(join(plugin, '.claude-plugin/plugin.json'), JSON.stringify({ name: 'agent' }));
	for (const skill of agent.skills)
		cpSync(
			join(agent.folder, 'skills', skill, 'SKILL.md'),
			join(plugin, 'skills', skill, 'SKILL.md')
		);
}

/** Only what Claude Code needs. An API key would be billed instead of the login. */
function environment(keys: Record<string, string>): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	for (const name of ['PATH', 'HOME', 'USER', 'LANG', 'TMPDIR'])
		if (process.env[name]) env[name] = process.env[name];
	for (const [id, key] of Object.entries(keys)) env[variable(id)] = key;
	return env;
}

async function run(
	agent: Agent,
	task: string,
	{ work, keys, signal }: { work: string; keys: Record<string, string>; signal: AbortSignal }
): Promise<Result> {
	const child = spawn('claude', argumentsFor(agent, work), {
		cwd: work,
		env: environment(keys),
		signal,
		killSignal: 'SIGKILL'
	});
	const failed = (text: string): Result => ({
		...{ ok: false, text, refused: [] },
		tokens: { read: 0, cached: 0, written: 0 }
	});
	let problem: string | undefined;
	let errors = '';
	child.on('error', (error: NodeJS.ErrnoException) => {
		if (signal.aborted) problem = `Stopped: it took longer than ${agent.minutes} minutes`;
		else if (error.code === 'ENOENT') problem = 'Claude Code (claude) is not installed';
		else problem = error.message;
	});
	const closed = new Promise<void>((done) => child.on('close', () => done()));
	child.stderr.setEncoding('utf8').on('data', (part: string) => {
		errors = (errors + part).slice(-1000);
	});
	// It may stop before it has read the task.
	child.stdin.on('error', () => {});
	// Claude Code would take a task that starts with a slash as one of its own commands.
	child.stdin.end(task.startsWith('/') ? `Task: ${task}` : task);

	let result: Result | undefined;
	for await (const line of createInterface({ input: child.stdout })) {
		const message = parse(line);
		if (message?.type === 'system' && message.subtype === 'init') {
			problem ??= missing(agent, message);
			// Without its tools, the agent would answer anyway.
			if (problem) child.kill('SIGKILL');
		}
		if (message?.type === 'result') result = resultOf(message);
	}
	await closed;
	if (problem) return failed(problem);
	return result ?? failed(`Claude Code stopped without an answer. ${errors}`.trim());
}

function parse(line: string): Message | undefined {
	try {
		return JSON.parse(line);
	} catch {
		return undefined;
	}
}

function missing(agent: Agent, { mcp_servers = [], tools = [] }: Message): string | undefined {
	for (const [id, { allow }] of Object.entries(agent.tools)) {
		const status = mcp_servers.find((server) => server.name === id)?.status ?? 'missing';
		// Its tools aren't known yet while it's pending.
		if (status === 'pending') continue;
		if (status !== 'connected') return `Can't connect to ${id} (${status}). Check its url and key`;
		const unknown = allow.find((tool) => !tools.includes(toolName(id, tool)));
		if (unknown) return `${id} doesn't offer ${unknown} with this key`;
	}
}

function resultOf({ is_error, result, permission_denials = [], usage = {} }: Message): Result {
	const count = (name: string) => usage[name] ?? 0;
	return {
		// `subtype` says "success" even when the model couldn't be reached.
		ok: is_error === false,
		text: result ?? 'Claude Code stopped without an answer',
		refused: permission_denials.map(({ tool_name, tool_input }) =>
			tool_name === 'Skill' ? `Skill ${tool_input?.skill}` : tool_name
		),
		tokens: {
			read:
				count('input_tokens') +
				count('cache_read_input_tokens') +
				count('cache_creation_input_tokens'),
			cached: count('cache_read_input_tokens'),
			written: count('output_tokens')
		}
	};
}
