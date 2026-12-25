// tarol upgrade: moves a project to the newest Tarol release (docs/roll-forward.md).
// A Tarol version is three releases, one per repository, in lockstep (D-37). Each attaches its SBOM to the GitHub release only
// after its packages are on the feed, so a version is complete when all three SBOMs are there; the SBOMs also say which packages
// the version has and which third-party packages come with it. A project that uses Tarol Lens waits for its release too: a fourth
// repository, in lockstep, which the other projects never ask.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

export const repositories = ['Tarol-Net', 'Tarol-Svelte', 'Tarol-Language'] as const;
type Repository = typeof repositories[number] | 'Tarol-Lens';
const usesLens = (packages: Iterable<string>) => [...packages].some(name => /^(Tarol\.Lens|@clorat\/tarol-lens)$/i.test(name));

export interface Component { name: string, version: string, purl?: string }
export interface Sbom { components: Component[] }
/** Where the releases are read from: per repository the versions that have an SBOM, and that SBOM. */
export interface Releases { versions(repository: Repository): Promise<Set<string>>, sbom(repository: Repository, version: string): Promise<Sbom> }

/** What the project or the releases have wrong: said in one line, nothing was written. */
export class UpgradeProblem extends Error {}

const semver = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

/** The order of two versions (SemVer 2.0 §11: a pre-release is below its release, numbers compare as numbers). */
export function compareVersions(a: string, b: string): number {
    const [x, y] = [semver.exec(a), semver.exec(b)];
    if (!x || !y) throw new UpgradeProblem(`not a version: ${x ? b : a}`);
    for (const i of [1, 2, 3]) if (x[i] !== y[i]) return Number(x[i]) - Number(y[i]);
    if (x[4] === y[4]) return 0;
    if (x[4] === undefined) return 1;
    if (y[4] === undefined) return -1;
    const [p, q] = [x[4].split('.'), y[4].split('.')];
    for (let i = 0; i < Math.max(p.length, q.length); i++) {
        const [l, r] = [p[i], q[i]];
        if (l === r) continue;
        if (l === undefined) return -1;
        if (r === undefined) return 1;
        const [ln, rn] = [/^\d+$/.test(l), /^\d+$/.test(r)];
        if (ln && rn) return Number(l) - Number(r);
        if (ln !== rn) return ln ? -1 : 1;
        return l < r ? -1 : 1;
    }
    return 0;
}
const prerelease = (v: string) => v.includes('-');

/** The GitHub releases of the repositories; `token` only raises the rate limit, the repositories are public. */
export function gitHubReleases(api: string, token?: string): Releases {
    const assets = new Map<string, string>();
    const get = async (url: string, accept: string): Promise<unknown> => {
        const answer = await fetch(url, { headers: { accept, ...(token ? { authorization: `Bearer ${token}` } : {}) } })
            .catch((e: unknown) => { throw new UpgradeProblem(`${url}: ${e instanceof Error ? e.message : String(e)}`); });
        if (!answer.ok) throw new UpgradeProblem(`${url}: ${answer.status} ${answer.statusText}`);
        return answer.json();
    };
    return {
        async versions(repository) {
            const found = await get(`${api}/repos/CLorat/${repository}/releases?per_page=100`, 'application/vnd.github+json') as
                { tag_name: string, draft: boolean, assets: { name: string, url: string }[] }[];
            const versions = new Set<string>();
            for (const release of found) {
                const version = release.tag_name.replace(/^v/, '');
                const asset = release.assets.find(a => a.name.endsWith('.cdx.json'));
                if (release.draft || !semver.test(version) || !asset) continue;
                versions.add(version);
                assets.set(`${repository}@${version}`, asset.url);
            }
            return versions;
        },
        async sbom(repository, version) {
            const bom = await get(assets.get(`${repository}@${version}`)!, 'application/octet-stream') as Partial<Sbom>;
            if (!Array.isArray(bom.components)) throw new UpgradeProblem(`${repository} ${version}: its SBOM lists no components`);
            return bom as Sbom;
        },
    };
}

interface Pin { file: string, version: string }
interface Uses { pins: Pin[], packages: Map<string, string>, files: Map<string, string> }

const ours = (name: string) => /^(Tarol(\..+)?|@clorat\/tarol(-.+)?)$/.test(name);
const version = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?`;
const property = new RegExp(String.raw`(<TarolVersion\b[^>]*>\s*)(${version})(\s*</TarolVersion>)`, 'g');
const reference = /<(?:PackageVersion|PackageReference|GlobalPackageReference)\b[^>]*>/g;
const literal = new RegExp(String.raw`(\bVersion=")(${version})(")`);
const dependency = new RegExp(String.raw`("(@clorat/tarol(?:-[a-z0-9-]+)?)"\s*:\s*"[~^]?)(${version})(")`, 'g');

/** Every place of the project that names a Tarol version, and with `to` the files' texts at that version. */
export function scan(project: string, to?: string): Uses {
    const uses: Uses = { pins: [], packages: new Map(), files: new Map() };
    const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) {
                if (!entry.name.startsWith('.') && !['node_modules', 'bin', 'obj', 'artifacts', 'dist'].includes(entry.name)) walk(path);
                continue;
            }
            const xml = /\.(props|targets|csproj)$/.test(entry.name);
            if (!entry.isFile() || !(xml || entry.name === 'package.json')) continue;
            const file = relative(project, path).replaceAll('\\', '/');
            const text = readFileSync(path, 'utf8');
            const pinned = (before: string, at: string, after: string) => { uses.pins.push({ file, version: at }); return before + (to ?? at) + after; };
            const next = xml
                ? text.replace(property, (_, a: string, v: string, b: string) => pinned(a, v, b)).replace(reference, element => {
                    const name = /\b(?:Include|Update)="([^"]+)"/.exec(element)?.[1];
                    if (!name || !ours(name)) return element;
                    uses.packages.set(name, file);
                    return element.replace(literal, (_, a: string, v: string, b: string) => pinned(a, v, b));
                })
                : text.replace(dependency, (_, a: string, name: string, v: string, b: string) => { uses.packages.set(name, file); return pinned(a, v, b); });
            if (next !== text) uses.files.set(path, next);
        }
    };
    walk(project);
    return uses;
}

/** The third-party packages of an SBOM: name with ecosystem → versions. */
function thirdParty(bom: Sbom): Map<string, string> {
    const found = new Map<string, Set<string>>();
    for (const c of bom.components) {
        if (ours(c.name) || /^Tarol-/.test(c.name)) continue; // Tarol Lens bundles Tarol-Language
        const key = `${c.name} (${/^pkg:([^/]+)/.exec(c.purl ?? '')?.[1] ?? 'other'})`;
        found.set(key, (found.get(key) ?? new Set()).add(c.version));
    }
    return new Map([...found].map(([k, v]) => [k, [...v].sort().join(', ')]));
}

async function summary(from: string, to: string, releases: Releases, have: Map<Repository, Set<string>>, boms: Map<Repository, Sbom>): Promise<string> {
    const repositories = [...have.keys()];
    const lines = [`Moves Tarol from \`${from}\` to \`${to}\`.`, '', '| Repository | Release | Changes |', '|---|---|---|'];
    for (const r of repositories) {
        const at = `https://github.com/CLorat/${r}`;
        lines.push(`| ${r} | [${to}](${at}/releases/tag/v${to}) | [v${from}...v${to}](${at}/compare/v${from}...v${to}), [changelog](${at}/blob/v${to}/CHANGELOG.md) |`);
    }
    lines.push('', '### Third-party packages (from the releases\' SBOMs)', '');
    const rows: string[] = [], unknown: Repository[] = [];
    for (const r of repositories) {
        if (!have.get(r)!.has(from)) { unknown.push(r); continue; }
        const [before, after] = [thirdParty(await releases.sbom(r, from)), thirdParty(boms.get(r)!)];
        for (const name of [...new Set([...before.keys(), ...after.keys()])].sort()) {
            if (before.get(name) !== after.get(name)) rows.push(`| ${r} | ${name} | ${before.get(name) ?? '–'} | ${after.get(name) ?? '–'} |`);
        }
    }
    if (rows.length > 0) lines.push('| Repository | Package | Before | After |', '|---|---|---|---|', ...rows);
    else if (unknown.length < repositories.length) lines.push(`No change${unknown.length ? ' in the others' : ''}.`);
    if (unknown.length > 0) lines.push(...(rows.length ? [''] : []), `Not compared: ${unknown.join(', ')} ${from} has no SBOM.`);
    return lines.join('\n') + '\n';
}

export interface UpgradeOptions { to?: string, out?: string, log?: (line: string) => void }

/** Moves the project; returns the version it is at afterwards. Nothing is written when anything is wrong. */
export async function upgrade(project: string, releases: Releases, { to, out, log = console.log }: UpgradeOptions = {}): Promise<string> {
    const { pins, packages: used } = scan(project);
    const needed: Repository[] = usesLens(used.keys()) ? [...repositories, 'Tarol-Lens'] : [...repositories];
    if (pins.length === 0) throw new UpgradeProblem(`${project}: no TarolVersion, Tarol.* package or @clorat/tarol dependency with a version`);
    const versions = [...new Set(pins.map(p => p.version))].sort(compareVersions);
    const from = versions[0]!, highest = versions.at(-1)!;
    if (versions.length > 1) log(`the project names several versions: ${pins.map(p => `${p.file} ${p.version}`).filter((p, i, all) => all.indexOf(p) === i).join(', ')}`);

    const have = new Map(await Promise.all(needed.map(async r => [r, await releases.versions(r)] as const)));
    const complete = (v: string) => needed.every(r => have.get(r)!.has(v));
    if (to !== undefined) {
        if (!semver.test(to)) throw new UpgradeProblem(`not a version: ${to}`);
        if (compareVersions(to, highest) < 0) throw new UpgradeProblem(`${to} is older than ${highest}; upgrade only rolls forward`);
        const missing = needed.filter(r => !have.get(r)!.has(to));
        if (missing.length > 0) throw new UpgradeProblem(`${to} is not a complete release: no release with an SBOM in ${missing.join(', ')}`);
    }
    // a project on a release is not moved to a pre-release by itself; --to does it
    const newer = [...new Set([...have.values()].flatMap(s => [...s]))]
        .filter(v => compareVersions(v, highest) > 0 && (prerelease(highest) || !prerelease(v))).sort(compareVersions).reverse();
    const target = to ?? newer.find(complete) ?? highest;
    for (const v of newer) {
        if (to !== undefined || compareVersions(v, target) <= 0) break;
        log(`${v} is not complete yet: no release with an SBOM in ${needed.filter(r => !have.get(r)!.has(v)).join(', ')}`);
    }
    if (versions.length === 1 && target === from) { log(`Tarol ${from}: up to date`); return from; }
    if (!complete(target)) throw new UpgradeProblem(`the project names ${versions.join(' and ')}, and ${target} is not a complete release; set one version by hand`);

    const boms = new Map(await Promise.all(needed.map(async r => [r, await releases.sbom(r, target)] as const)));
    const { packages, files } = scan(project, target);
    const shipped = new Set([...boms.values()].flatMap(b => b.components.filter(c => c.version === target).map(c => c.name.toLowerCase())));
    const gone = [...packages].filter(([name]) => !shipped.has(name.toLowerCase()));
    if (gone.length > 0) throw new UpgradeProblem(`Tarol ${target} has no ${gone.map(([name, file]) => `${name} (${file})`).join(', ')}; read its changelog and change the project by hand`);

    const text = await summary(from, target, releases, have, boms);
    for (const [path, next] of files) { writeFileSync(path, next); log(`${relative(project, path)}: ${target}`); }
    if (out !== undefined) {
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, 'version'), `${target}\n`);
        writeFileSync(join(out, 'summary.md'), text);
    }
    log(`Tarol ${from} -> ${target}. Next: refresh the lockfiles, run tarol generate, build, and regenerate the typed client`);
    return target;
}
