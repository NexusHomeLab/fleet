import { AgentProblem, readAgent } from './agent.ts';
import { runAgent, runnerFor } from './runner.ts';

const usage = `Usage:
  node src/cli.ts check <folder>          Checks an agent's folder
  node src/cli.ts run <folder> "<task>"   Gives the agent a task and prints its answer`;

const [command, folder, task, ...rest] = process.argv.slice(2);

try {
	if (command === 'check' && folder && task === undefined) {
		const agent = readAgent(folder);
		runnerFor(agent);
		console.log(
			`OK. It runs with ${agent.runner} and ${agent.model}, up to ${agent.minutes} minutes`
		);
		for (const [id, { url, key, allow }] of Object.entries(agent.tools))
			console.log(
				`  ${id}: ${allow.join(', ')}\n    at ${url}, ${key ? `gets ${key}` : 'without a key'}`
			);
		if (agent.skills.length) console.log(`  skills: ${agent.skills.join(', ')}`);
	} else if (command === 'run' && folder && task?.trim() && !rest.length) {
		const { ok, text, refused, tokens } = await runAgent(readAgent(folder), task);
		// Only the answer goes to standard output, so another program can use it.
		if (ok) console.log(text);
		else console.error(`Failed: ${text}`);
		if (refused.length) console.error(`Refused: ${refused.join(', ')}`);
		console.error(`Tokens: ${tokens.read} read, ${tokens.written} written`);
		process.exitCode = ok ? 0 : 1;
	} else {
		console.error(usage);
		process.exitCode = 2;
	}
} catch (problem) {
	if (!(problem instanceof AgentProblem)) throw problem;
	console.error(problem.message);
	process.exitCode = 1;
}
