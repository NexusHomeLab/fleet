import { AgentProblem, readAgent } from './agent.ts';

/**
 * Replaces invisible characters that could move the cursor or reorder text from a folder, an app or a model.
 * U+200D stays, because it joins emoji.
 */
const plain = (text: string) =>
	text.replace(/(?![\n\t\u200D])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '\uFFFD');

const [command, folder, ...rest] = process.argv.slice(2);

try {
	if (command === 'check' && folder && !rest.length) {
		const agent = readAgent(folder);
		const lines = [
			`OK. It runs with ${agent.runner} and ${agent.model}, up to ${agent.minutes} minutes`,
			...Object.entries(agent.tools).flatMap(([id, { url, key, allow }]) => [
				`  ${id}: ${allow.join(', ')}`,
				// What comes after the question mark may be private.
				`    at ${url.replace(/\?.*/s, '?…')}, ${key ? `gets ${key}` : 'without a key'}`
			])
		];
		if (agent.skills.length) lines.push(`  skills: ${agent.skills.join(', ')}`);
		console.log(plain(lines.join('\n')));
	} else {
		console.error("Usage: node src/cli.ts check <folder>   Checks an agent's folder");
		process.exitCode = 2;
	}
} catch (problem) {
	if (!(problem instanceof AgentProblem)) throw problem;
	console.error(plain(problem.message));
	process.exitCode = 1;
}
