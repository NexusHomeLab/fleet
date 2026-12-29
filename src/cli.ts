import { homedir } from 'node:os';
import { join } from 'node:path';
import { AgentProblem, readAgent } from './agent.ts';
import { Chats } from './chats.ts';
import { runAgent, runnerFor } from './runner.ts';
import { type Remote, serve } from './server.ts';

const usage = `Usage:
  node src/cli.ts check <folder>          Checks an agent's folder
  node src/cli.ts run <folder> "<task>"   Gives the agent a task and prints its answer
  node src/cli.ts serve <folder>          Lets you chat with every agent in a folder, on this computer`;

/**
 * Replaces invisible characters that could move the cursor or reorder text from a folder, an app or a model.
 * U+200D stays, because it joins emoji.
 */
const plain = (text: string) =>
	text.replace(/(?![\n\t\u200D])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '\uFFFD');

function otherDevices({ FLEET_URL: url, FLEET_USER: user }: NodeJS.ProcessEnv): Remote | undefined {
	if (!url && !user) return;
	if (!url || !user) throw new AgentProblem('Set both FLEET_URL and FLEET_USER, or neither');
	const { protocol, origin, href } = URL.parse(url) ?? {};
	// Nothing after the address: it would be ignored.
	if (protocol !== 'https:' || !origin || href !== `${origin}/`)
		throw new AgentProblem('FLEET_URL must look like https://my-server.example.ts.net');
	return { origin, user: user.toLowerCase() };
}

const [command, folder, task, ...rest] = process.argv.slice(2);

try {
	if (command === 'check' && folder && task === undefined) {
		const agent = readAgent(folder);
		runnerFor(agent);
		const lines = [
			`OK. It runs with ${agent.runner} and ${agent.model}, up to ${agent.minutes} minutes`,
			...Object.entries(agent.tools).flatMap(([id, { url, key, allow }]) => [
				`  ${id}: ${allow.join(', ')}`,
				// What comes after the path may be private.
				`    at ${url.replace(/[?#].*/s, '…')}, ${key ? `gets ${key}` : 'without a key'}`
			])
		];
		if (agent.skills.length) lines.push(`  skills: ${agent.skills.join(', ')}`);
		if (agent.otherSkills.length)
			lines.push(`  skills that are off: ${agent.otherSkills.join(', ')}`);
		console.log(plain(lines.join('\n')));
	} else if (command === 'run' && folder && task?.trim() && !rest.length) {
		const { ok, text, refused, tokens } = await runAgent(readAgent(folder), task);
		// Only the answer goes to standard output, so another program can use it.
		if (ok) console.log(plain(text));
		else console.error(plain(`Failed: ${text}`));
		if (refused.length)
			console.error(
				plain(`Refused: ${refused.map(({ app, name }) => `${app} ${name}`).join(', ')}`)
			);
		console.error(
			`Tokens: ${tokens.read} read (${tokens.cached} from the cache), ${tokens.written} written`
		);
		process.exitCode = ok ? 0 : 1;
	} else if (command === 'serve' && folder && task === undefined) {
		const data = process.env.FLEET_DATA || join(homedir(), '.local/share/fleet');
		const chats = new Chats(folder, data);
		const problems = chats.agents().filter(({ problem }) => problem);
		for (const { name, problem } of problems) console.error(plain(`${name}: ${problem}`));
		const port = Number(process.env.FLEET_PORT || 4100);
		if (!Number.isInteger(port) || port < 1 || port > 65535)
			throw new AgentProblem('FLEET_PORT must be a number from 1 to 65535');
		const remote = otherDevices(process.env);
		const server = await serve(chats, port, remote, process.env.FLEET_HOST || undefined);
		console.log(`Open http://localhost:${port}. Press Ctrl+C to stop`);
		if (remote) console.log(`On the other devices of ${remote.user}: ${remote.origin}`);
		for (const signal of ['SIGINT', 'SIGTERM'] as const)
			process.once(signal, async () => {
				await chats.stopAll();
				server.closeAllConnections();
				server.close();
			});
	} else {
		console.error(usage);
		process.exitCode = 2;
	}
} catch (problem) {
	if (!(problem instanceof AgentProblem)) throw problem;
	console.error(plain(problem.message));
	process.exitCode = 1;
}
