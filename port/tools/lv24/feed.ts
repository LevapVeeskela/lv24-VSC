#!/usr/bin/env bun
// Makes the update feed of a release out of its packages and the entries the packagers wrote beside them:
//   <platform>.json  what the app asks for (native/crates/app/src/update.rs, port/notes.md "Update feed")
//   editor.json      every package of the release, for the LV24 tray app: names only, no addresses
// The feed is GitHub's: these files go on the release with the packages. This script checks, writes and prints the
// command that publishes. It asks no server and publishes nothing. The same packages give the same bytes.
// Usage: bun port/tools/lv24/feed.ts <packages> <feed> (--previous <editor.json of the last release> | --first) [--mac-team <Team ID>]
import { createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import brand from './brand.json';

/** `IUpdate`, as port/tools/package/app-files.ts `writeFeedEntries` writes it. */
export interface Entry {
	/** The commit of the build. */
	version: string;
	productVersion: string;
	release: number;
	timestamp: number;
	url: string;
	sha256hash: string;
	prerelease: boolean;
}

export interface EditorList {
	schema: 1;
	/** The version people see: `productVersion` with `release` as its fourth number. */
	version: string;
	date: string;
	commit: string;
	/** `team`: the Apple Team ID of a macOS package that is signed with a Developer ID. Without it the tray app does not install the package but leads to the page of the release. */
	files: { platform: string; name: string; size: number; sha256: string; team?: string }[];
}

export interface Release {
	list: EditorList;
	/** The files of the feed by name. */
	feed: Map<string, string>;
	/** Platforms of the previous release that this one leaves without an update. */
	dropped: string[];
}

export const listName = 'editor.json';
const { updateUrl } = brand.product;

/** Each platform the app or the tray app asks for, with the name its packager gives the package. */
const platforms: Record<string, (version: string) => string> = {
	...Object.fromEntries(['win32-x64', 'win32-arm64', 'darwin-arm64', 'darwin-x64'].map(platform => [platform, (version: string) => `${brand.fileName}-${version}-${platform}.zip`])),
	...Object.fromEntries(['linux-x64', 'linux-arm64'].map(platform => [platform, (version: string) => `${brand.fileName}-${version}-${platform}.tar.gz`])),
	...Object.fromEntries(['x64', 'arm64'].map(arch => [`win32-${arch}-user`, (version: string) => `${brand.fileName}UserSetup-${arch}-${version}.exe`])),
};

const tagOf = (version: string) => `v${version}`;
const isMac = (platform: string) => platform.startsWith('darwin-');
const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0;
const isText = (value: unknown, form: RegExp) => typeof value === 'string' && form.test(value);

function parsed(file: string, text: string): Record<string, unknown> {
	try {
		const value = JSON.parse(text);
		if (value && typeof value === 'object' && !Array.isArray(value)) {
			return value;
		}
	} catch {
		// Told below, with the name of the file.
	}
	throw new Error(`${file} is not a JSON object`);
}

function entryOf(file: string, text: string): Entry {
	const value = parsed(file, text);
	const fits: Record<keyof Entry, boolean> = {
		version: isText(value.version, /^[0-9a-f]{40}$/),
		productVersion: isText(value.productVersion, /^\d+\.\d+\.\d+$/),
		release: isCount(value.release),
		timestamp: isCount(value.timestamp),
		url: isText(value.url, /./),
		sha256hash: isText(value.sha256hash, /^[0-9a-f]{64}$/),
		prerelease: value.prerelease === false,
	};
	const wrong = Object.entries(fits).filter(([, fit]) => !fit).map(([key]) => `${key} ${JSON.stringify(value[key])}`);
	if (wrong.length) {
		throw new Error(`${file}: ${wrong.join(', ')} of a stable release expected`);
	}
	const { version, productVersion, release, timestamp, url, sha256hash, prerelease } = value as unknown as Entry;
	return { version, productVersion, release, timestamp, url, sha256hash, prerelease };
}

/** Whether version `a` is above `b`, number by number. */
export function isNewer(a: string, b: string): boolean {
	const [left, right] = [a, b].map(version => {
		if (!/^\d+(\.\d+){3}$/.test(version)) {
			throw new Error(`${JSON.stringify(version)} is not a version of four numbers`);
		}
		return version.split('.').map(Number);
	});
	const at = left.findIndex((number, index) => number !== right[index]);
	return at >= 0 && left[at] > right[at];
}

async function sha256Of(path: string): Promise<string> {
	const hasher = new Bun.CryptoHasher('sha256');
	for await (const chunk of createReadStream(path)) {
		hasher.update(chunk);
	}
	return hasher.digest('hex');
}

/** Reads and checks the folder `packages`; throws with everything that is wrong in it. */
export async function releaseOf(packages: string, previous?: EditorList, macTeam?: string): Promise<Release> {
	const [problems, entries, files]: [string[], Map<string, Entry>, Map<string, number>] = [[], new Map(), new Map()];
	for (const file of readdirSync(packages).sort()) {
		const stat = lstatSync(join(packages, file));
		const platform = file.replace(/\.json$/, '');
		if (!stat.isFile()) {
			problems.push(`${file} is ${stat.isSymbolicLink() ? 'a link' : 'not a file'}`);
		} else if (!file.endsWith('.json')) {
			files.set(file, stat.size);
		} else if (!Object.hasOwn(platforms, platform)) {
			problems.push(`${file}: no platform "${platform}", only ${Object.keys(platforms).join(', ')}`);
		} else {
			try {
				entries.set(platform, entryOf(file, readFileSync(join(packages, file), 'utf8')));
			} catch (error) {
				problems.push((error as Error).message);
			}
		}
	}
	const versions = new Set([...entries.values()].map(entry => `${entry.productVersion}.${entry.release}`));
	const commits = new Set([...entries.values()].map(entry => entry.version));
	if (versions.size > 1 || commits.size > 1) {
		problems.push(`one release is one version of one commit, found ${[...versions].join(', ')} of ${[...commits].join(', ')}`);
	}
	const list: EditorList['files'] = [];
	for (const [platform, entry] of entries) {
		const version = `${entry.productVersion}.${entry.release}`;
		const name = platforms[platform](version);
		const url = `${updateUrl}/download/${tagOf(version)}/${name}`;
		if (entry.url !== url) {
			problems.push(`${platform}.json leads to ${entry.url}, not to ${url}`);
		}
		const size = files.get(name);
		files.delete(name);
		if (!size) {
			problems.push(`${platform}.json: ${size === 0 ? 'empty' : 'no'} ${name}`);
			continue;
		}
		const sha256 = await sha256Of(join(packages, name));
		if (sha256 !== entry.sha256hash) {
			problems.push(`${name}: SHA-256 ${sha256}, but ${platform}.json says ${entry.sha256hash}`);
		}
		const team = isMac(platform) ? macTeam : undefined;
		const before = previous?.files.find(file => file.platform === platform)?.team;
		if (before && before !== team) {
			problems.push(`${name}: the published app is signed by ${before} and takes no update from ${team ?? 'a build without a Developer ID'}`);
		}
		list.push({ platform, name, size, sha256, ...(team && { team }) });
	}
	problems.push(...[...files.keys()].map(file => `${file} has no entry of its platform beside it, or does not belong here`));
	if (macTeam !== undefined && !/^[A-Z0-9]{10}$/.test(macTeam)) {
		problems.push(`${JSON.stringify(macTeam)} is not an Apple Team ID`);
	}
	const [version] = versions;
	if (!version && !problems.length) {
		problems.push('no packages');
	}
	if (previous && version && !isNewer(version, previous.version)) {
		problems.push(`version ${version} is not above the published ${previous.version}: raise "release" in port/product.json and build again`);
	}
	if (problems.length) {
		throw new Error(`${packages} is not a release:\n${problems.map(problem => `  ${problem}`).join('\n')}`);
	}
	const date = new Date(Math.max(...[...entries.values()].map(entry => entry.timestamp))).toISOString();
	const editor: EditorList = { schema: 1, version, date, commit: [...commits][0], files: list };
	return {
		list: editor,
		feed: new Map([...[...entries].map(([platform, entry]) => [`${platform}.json`, entry] as const), [listName, editor] as const].map(([name, value]) => [name, `${JSON.stringify(value, null, '\t')}\n`])),
		dropped: (previous?.files ?? []).map(file => file.platform).filter(platform => !entries.has(platform)),
	};
}

/** The published list the new version has to be above. */
export function previousList(path: string): EditorList {
	const list = parsed(path, readFileSync(path, 'utf8')) as unknown as EditorList;
	if (list.schema !== 1 || !/^\d+(\.\d+){3}$/.test(list.version) || !Array.isArray(list.files)) {
		throw new Error(`${path} is not the ${listName} of a release`);
	}
	return list;
}

/** Writes the feed into its own folder, which holds nothing else afterwards. */
export function writeFeed(folder: string, packages: string, feed: Map<string, string>) {
	if (resolve(folder) === resolve(packages)) {
		throw new Error('the feed needs its own folder: the entries of the packagers have the same names');
	}
	mkdirSync(folder, { recursive: true });
	const others = readdirSync(folder).filter(file => !feed.has(file));
	if (others.length) {
		throw new Error(`${folder} holds other files: ${others.join(', ')}`);
	}
	for (const [name, text] of feed) {
		writeFileSync(join(folder, name), text);
	}
}

const quoted = (text: string) => `"${text.replaceAll('\\', '/')}"`;

/** The release goes on the commit that was built: a tag starts the workflows of its commit, and that one has none. */
export function publishCommand({ list, feed }: Release, packages: string, folder: string): string {
	const files = [...list.files.map(file => join(packages, file.name)), ...[...feed.keys()].map(name => join(folder, name))];
	return [
		`gh release create ${tagOf(list.version)} --repo ${new URL(brand.repository).pathname.slice(1)} --target ${list.commit} --latest`,
		`--title ${quoted(`${brand.product.nameLong} ${list.version}`)} --notes-file <notes.md>`,
		...files.map(quoted),
	].join(' \\\n  ');
}

/** The workflows that a tag on `commit` would start; nothing when this checkout does not know the commit. */
export function workflowsOf(commit: string, checkout: string): string[] | undefined {
	const { exitCode, stdout } = Bun.spawnSync(['git', 'ls-tree', '-r', '--name-only', commit, '--', '.github/workflows'], { cwd: checkout, stderr: 'ignore' });
	return exitCode === 0 ? stdout.toString().split('\n').filter(Boolean) : undefined;
}

if (import.meta.main) {
	try {
		const { values, positionals: [packages, folder, ...rest] } = parseArgs({
			allowPositionals: true,
			options: { previous: { type: 'string' }, first: { type: 'boolean', default: false }, 'mac-team': { type: 'string' } },
		});
		const { previous, first, 'mac-team': macTeam } = values;
		if (!packages || !folder || rest.length || first === !!previous) {
			throw new Error(`Usage: bun port/tools/lv24/feed.ts <packages> <feed> (--previous <${listName} of the last release> | --first) [--mac-team <Team ID>]\nThe list of the last release: gh release download --repo ${new URL(brand.repository).pathname.slice(1)} --pattern ${listName} --output previous.json`);
		}
		if (!existsSync(packages)) {
			throw new Error(`no folder ${packages}`);
		}
		const release = await releaseOf(packages, previous ? previousList(previous) : undefined, macTeam);
		const { version, commit, files } = release.list;
		const checkout = join(import.meta.dir, '../../..');
		const workflows = workflowsOf(commit, checkout);
		if (workflows?.length) {
			throw new Error(`a tag on ${commit} would start ${workflows.join(', ')}: build from the branded branch, which has none`);
		}
		writeFeed(folder, packages, release.feed);
		files.forEach(file => console.log(`${file.sha256}  ${file.name}  ${file.size}`));
		release.dropped.forEach(platform => console.log(`WARNING: ${platform} was in the last release and is not in this one: its users get no update`));
		if (files.some(file => isMac(file.platform) && !file.team)) {
			console.log('WARNING: no --mac-team, so the tray app sends the users of macOS to the page of the release instead of installing');
		}
		if (!workflows) {
			console.log(`WARNING: this checkout does not know ${commit}. Publish only if it has no .github/workflows.`);
		}
		console.log(`${folder}: the feed of ${version}. To publish it, push the commit first, then:\n\n${publishCommand(release, packages, folder)}`);
	} catch (error) {
		console.error((error as Error).message);
		process.exit(1);
	}
}
