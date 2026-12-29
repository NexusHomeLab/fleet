import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';

/** Writes files to a temporary folder, which is removed after the test. */
export function folderWith(t: TestContext, files: Record<string, string>): string {
	const folder = mkdtempSync(join(tmpdir(), 'fleet-test-'));
	t.after(() => rmSync(folder, { recursive: true, force: true }));
	for (const [file, content] of Object.entries(files)) {
		mkdirSync(dirname(join(folder, file)), { recursive: true });
		writeFileSync(join(folder, file), content);
	}
	return folder;
}

export const settings = `
runner: claude-code
model: some-model
limits: { minutes: 1 }
tools:
  my-app: { url: 'http://localhost:1/mcp', key: MY_APP_KEY, allow: [read_it] }
skills: [do-it]
`;

export const skill = '---\nname: do-it\ndescription: How to do it.\n---\n\nDo it.\n';

export const complete = {
	'agent.yaml': settings,
	'instructions.md': 'Be brief.',
	'skills/do-it/SKILL.md': skill
};
