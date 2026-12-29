import { type Agent, AgentProblem } from './agent.ts';
import { claudeCode } from './runners/claude-code.ts';

export interface Result {
	/** False if the agent couldn't finish. Then `text` says why. */
	ok: boolean;
	text: string;
	/** Tools it tried to use, but wasn't allowed to. */
	refused: string[];
	/** `cached` is the part of `read` that the provider still had, which costs less. */
	tokens: { read: number; cached: number; written: number };
}

/**
 * Runs an agent once with one AI program. A runner has to make sure that the agent can use only its own tools and
 * skills, and has to stop when `signal` aborts.
 * `keys` holds the value of each tool's key, by the name of the tool.
 */
export type Runner = (
	agent: Agent,
	task: string,
	options: { keys: Record<string, string>; signal: AbortSignal }
) => Promise<Result>;

const runners: Record<string, Runner> = { 'claude-code': claudeCode };

export function runnerFor(agent: Agent): Runner {
	if (!Object.hasOwn(runners, agent.runner))
		throw new AgentProblem(`runner must be one of: ${Object.keys(runners).join(', ')}`);
	return runners[agent.runner];
}

export function runAgent(agent: Agent, task: string, env = process.env): Promise<Result> {
	const run = runnerFor(agent);
	const keys: Record<string, string> = {};
	for (const [id, { key }] of Object.entries(agent.tools)) {
		if (!key) continue;
		const value = env[key];
		if (!value) throw new AgentProblem(`${id} needs a key: set ${key} in the environment`);
		keys[id] = value;
	}
	return run(agent, task, { keys, signal: AbortSignal.timeout(agent.minutes * 60_000) });
}
