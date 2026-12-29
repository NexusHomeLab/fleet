import { type Agent, AgentProblem } from './agent.ts';
import { claudeCode } from './runners/claude-code.ts';

export interface Result {
	/** False if the agent couldn't finish. Then `text` says why. */
	ok: boolean;
	text: string;
	/** Tools it tried to use, but wasn't allowed to. */
	refused: Action[];
	/** `cached` is the part of `read` that the provider still had, which costs less. */
	tokens: { read: number; cached: number; written: number };
	/** What to pass on to continue the conversation. It's there even if the agent was stopped. */
	session?: string;
}

/** A tool of an app, or a skill. */
export interface Action {
	app: string;
	name: string;
}

/** What an agent does while it's working: it writes, starts an action, or an action ends. */
export type Progress =
	| { type: 'text'; text: string }
	| ({ type: 'action'; id: string } & Action)
	| { type: 'end'; id: string; state: 'done' | 'failed' | 'refused' };

/** For an agent that remembers. The folder has to be the conversation's own, and stays until it's forgotten. */
export interface Conversation {
	folder: string;
	/** From the result of the turn before. Without it, the conversation starts here. */
	session?: string;
	onProgress: (progress: Progress) => void;
}

interface Options {
	/** The value of each tool's key, by the name of the tool. */
	keys: Record<string, string>;
	signal: AbortSignal;
	/** Without it, nothing is kept. */
	conversation?: Conversation;
}

export interface Runner {
	/**
	 * Runs an agent for one task or turn with one AI program. It has to make sure that the agent can use only its own
	 * tools and skills, as they are now, and has to stop when `signal` aborts.
	 */
	run(agent: Agent, task: string, options: Options): Promise<Result>;
	/** Deletes what the program kept about the conversation in this folder. */
	forget(folder: string): Promise<void>;
}

const runners: Record<string, Runner> = { 'claude-code': claudeCode };

export function runnerFor({ runner }: Pick<Agent, 'runner'>): Runner {
	if (!Object.hasOwn(runners, runner))
		throw new AgentProblem(`runner must be one of: ${Object.keys(runners).join(', ')}`);
	return runners[runner];
}

/** The value of each tool's key. They're in the environment, so they aren't in the agent's folder. */
export function keysFor(agent: Agent, env: NodeJS.ProcessEnv): Record<string, string> {
	const keys: Record<string, string> = {};
	for (const [id, { key }] of Object.entries(agent.tools)) {
		if (!key) continue;
		const value = env[key];
		if (!value) throw new AgentProblem(`${id} needs a key: set ${key} in the environment`);
		keys[id] = value;
	}
	return keys;
}

export function runAgent(
	agent: Agent,
	task: string,
	{ stop, ...options }: { stop?: AbortSignal; conversation?: Conversation } = {},
	env = process.env
): Promise<Result> {
	const runner = runnerFor(agent);
	const keys = keysFor(agent, env);
	const limit = AbortSignal.timeout(agent.minutes * 60_000);
	const signal = stop ? AbortSignal.any([stop, limit]) : limit;
	return runner.run(agent, task, { ...options, keys, signal });
}
