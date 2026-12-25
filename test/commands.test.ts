// What the documents tell a person, an agent or CI to run. `npx tarol` (and its like) fetches the npm package `tarol` when
// @clorat/tarol is not installed: a stranger's code, run without a question where there is no terminal. `npm run tarol`
// runs what is installed or fails.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');

/** The commands in a text that ask a registry for a package named `tarol` when no bin of that name is installed. */
const fetching = (text: string) => text.split(/[\n`]/).flatMap(line =>
    [...line.matchAll(/\b(?:npx|pnpx|bunx|npm (?:exec|x)|pnpm (?:dlx|exec)|yarn (?:dlx|exec)|bun x)[ \t]/g)]
        .filter(runner => namesTarol(line.slice(runner.index + runner[0].length).trim().split(/[ \t]+/)))
        .map(runner => line.slice(runner.index)));

/** Whether the words after `npx` name the unscoped package: the first one that is no option, or the value of `-p`. */
const namesTarol = (words: string[]): boolean => {
    for (let i = 0; i < words.length; i++) {
        const option = /^(--package|-p)(?:=(.*))?$/.exec(words[i]);
        const name = option ? option[2] ?? words[++i] ?? '' : words[i];
        if (/^["']?tarol(?![\w/-])/.test(name)) return true;
        if (!option && !name.startsWith('-')) return false;
    }
    return false;
};

describe('documented commands', () => {
    it('the check finds what fetches the package tarol, and only that', () => {
        for (const command of ['npx tarol check .', 'npx --no tarol check .', 'npx -y tarol@latest generate .', 'npm exec -- tarol check .',
            'npm exec tarol', 'pnpm dlx tarol check .', 'npx -p tarol tarol check .', 'npx --package=tarol x', 'npx -p @clorat/tarol tarol check .', '$(npx tarol --version)'])
            expect([command, fetching(command).length]).toEqual([command, 1]);
        for (const command of ['npm run tarol -- check .', 'npx @clorat/tarol check .', 'npx tsx "$svelte/packages/tarol-codegen/src/cli.ts"', 'npx tarol-codegen a', 'tarol check .'])
            expect(fetching(command)).toEqual([]);
    });

    it('never run the unscoped package tarol', () => {
        const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n')
            .filter(f => /\.(md|mjs|js|ts|sh|ya?ml|json|tarol)$/.test(f) && !['CHANGELOG.md', 'test/commands.test.ts', 'package-lock.json'].includes(f));
        expect(files).toEqual(expect.arrayContaining(['README.md', 'packages/tarol/README.md', 'skills/tarol-model/SKILL.md', 'eng/release.mjs', '.github/workflows/release.yml']));
        expect(files.flatMap(f => fetching(readFileSync(join(root, f), 'utf8')).map(c => `${f}: ${c}`))).toEqual([]);
    });

    it('the skill, the package\'s README and the release notes say how to run what is installed', () => {
        for (const text of ['skills/tarol-model/SKILL.md', 'packages/tarol/README.md', 'README.md'].map(f => readFileSync(join(root, f), 'utf8')))
            expect(text).toContain('npm run tarol -- generate .');
        const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
        const notes = execFileSync(process.execPath, [join(root, 'eng', 'release.mjs'), 'notes', version, '--dry-run'], { encoding: 'utf8' });
        expect(notes.slice(notes.indexOf('### Install'))).toContain('npm run tarol -- generate .');
    });
});
