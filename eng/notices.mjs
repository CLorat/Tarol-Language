// THIRD-PARTY-NOTICES.txt of @clorat/tarol: the licences of the packages bundled into dist/tarol.js ask that their text and copyright
// go along with a copy. Written by eng/pack.mjs from what esbuild bundled, never by hand; a package without a licence text stops it.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const licenceFile = /^(licen[cs]e|copying)(\.(md|txt))?$/i;
const noticeFile = /^(notice|third-?party-?notices?)(\.(md|txt))?$/i;

/** `folders`: the bundled packages' folders below `root` (node_modules/…). */
export function notices(root, folders) {
    const texts = new Map(); // the same text once, with every package it is for
    for (const folder of folders) {
        const dir = join(root, folder), files = readdirSync(dir).sort();
        const { name, version, license } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
        if (!files.some(f => licenceFile.test(f))) throw new Error(`${name}@${version} is bundled and has no licence file; its notice must be found by hand`);
        for (const f of files.filter(f => licenceFile.test(f) || noticeFile.test(f))) {
            const text = readFileSync(join(dir, f), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/^\n+|\s+$/g, '');
            texts.set(text, [...(texts.get(text) ?? []), `${name} ${version} (${license}), ${f}`]);
        }
    }
    const line = '='.repeat(80);
    return ['THIRD-PARTY NOTICES', '',
        'dist/tarol.js contains the packages below. Each is under its own licence, given here as the package ships it.', '',
        ...[...texts].flatMap(([text, uses]) => [line, ...uses, line, '', text, ''])].join('\n');
}
