import { AgentProblem, readAgent } from './agent.ts';

const [command, folder, ...rest] = process.argv.slice(2);

try {
	if (command === 'check' && folder && !rest.length) {
		const agent = readAgent(folder);
		console.log(
			`OK. It runs with ${agent.runner} and ${agent.model}, up to ${agent.minutes} minutes`
		);
		for (const [id, { url, key, allow }] of Object.entries(agent.tools))
			console.log(
				`  ${id}: ${allow.join(', ')}\n    at ${url}, ${key ? `gets ${key}` : 'without a key'}`
			);
		if (agent.skills.length) console.log(`  skills: ${agent.skills.join(', ')}`);
	} else {
		console.error("Usage: node src/cli.ts check <folder>   Checks an agent's folder");
		process.exitCode = 2;
	}
} catch (problem) {
	if (!(problem instanceof AgentProblem)) throw problem;
	console.error(problem.message);
	process.exitCode = 1;
}
