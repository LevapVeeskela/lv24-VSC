import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import brand from './brand.json';
import { isNewer, previousList, publishCommand, releaseOf, workflowsOf, writeFeed, type EditorList, type Entry } from './feed.ts';

const commit = 'ab'.repeat(20);
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const zip = 'LV24VSC-1.151.0.6-darwin-arm64.zip';
const setup = 'LV24VSCUserSetup-x64-1.151.0.6.exe';
let root: string;
let packages: string;
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'lv24-feed-'));
	packages = join(root, 'packages');
	mkdirSync(packages);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** A package with its entry, as a packager leaves them. */
function pack(platform: string, name: string, change: Partial<Record<keyof Entry, unknown>> = {}) {
	const version = `${change.productVersion ?? '1.151.0'}.${change.release ?? 6}`;
	writeFileSync(join(packages, name), `the package ${name}`);
	const entry = { version: commit, productVersion: '1.151.0', release: 6, timestamp: 1_798_173_534_047, url: `${brand.product.updateUrl}/download/v${version}/${name}`, sha256hash: sha256(`the package ${name}`), prerelease: false, ...change };
	writeFileSync(join(packages, `${platform}.json`), JSON.stringify(entry));
}
const published = (version: string, ...platforms: string[]): EditorList => ({ schema: 1, version, date: '', commit, files: platforms.map(platform => ({ platform, name: '', size: 1, sha256: '' })) });

test('the app and the tray app get the same version, file and hash', async () => {
	pack('darwin-arm64', zip);
	pack('win32-x64-user', setup, { timestamp: 1_798_173_600_000 });

	const { feed, list, dropped } = await releaseOf(packages, published('1.151.0.5', 'darwin-arm64', 'linux-x64'));

	expect([...feed.keys()]).toEqual(['darwin-arm64.json', 'win32-x64-user.json', 'editor.json']);
	expect(JSON.parse(feed.get('darwin-arm64.json')!)).toEqual(JSON.parse(readFileSync(join(packages, 'darwin-arm64.json'), 'utf8')));
	expect(list).toEqual({
		schema: 1, version: '1.151.0.6', date: '2026-12-25T04:40:00.000Z', commit,
		files: [
			{ platform: 'darwin-arm64', name: zip, size: `the package ${zip}`.length, sha256: sha256(`the package ${zip}`) },
			{ platform: 'win32-x64-user', name: setup, size: `the package ${setup}`.length, sha256: sha256(`the package ${setup}`) },
		],
	});
	expect(JSON.parse(feed.get('editor.json')!)).toEqual(list);
	expect(dropped).toEqual(['linux-x64']);
});

test('the same packages give the same bytes', async () => {
	pack('win32-x64-user', setup);
	pack('darwin-arm64', zip);
	const [once, again] = [await releaseOf(packages), await releaseOf(packages)];
	expect([...again.feed]).toEqual([...once.feed]);
});

describe('a folder is refused', () => {
	const refused: [string, () => void, string][] = [
		['with a file that has no entry', () => writeFileSync(join(packages, 'notes.txt'), 'x'), 'notes.txt has no entry of its platform beside it, or does not belong here'],
		['with a folder in it', () => mkdirSync(join(packages, 'release')), 'release is not a file'],
		['with a platform nobody asks for', () => pack('beos-x64', 'LV24VSC-1.151.0.6-beos-x64.zip'), 'beos-x64.json: no platform "beos-x64"'],
		['with an entry for the pre-release channel', () => writeFileSync(join(packages, 'darwin-arm64-prerelease.json'), '{}'), 'no platform "darwin-arm64-prerelease"'],
		['with another hash than the entry says', () => writeFileSync(join(packages, zip), 'another build'), `${zip}: SHA-256 ${sha256('another build')}, but darwin-arm64.json says`],
		['with an empty package', () => writeFileSync(join(packages, zip), ''), `darwin-arm64.json: empty ${zip}`],
		['without the package of an entry', () => rmSync(join(packages, zip)), `darwin-arm64.json: no ${zip}`],
		['with a package of another version', () => pack('win32-x64-user', 'LV24VSCUserSetup-x64-1.151.0.5.exe'), `win32-x64-user.json: no ${setup}`],
		['with an address outside of our releases', () => pack('darwin-arm64', zip, { url: `https://example.com/${zip}` }), `darwin-arm64.json leads to https://example.com/${zip}, not to ${brand.product.updateUrl}/download/v1.151.0.6/${zip}`],
		['with an address that climbs out', () => pack('darwin-arm64', zip, { url: `${brand.product.updateUrl}/download/v1.151.0.6/../../../../other/${zip}` }), 'darwin-arm64.json leads to'],
		['with a build from before the feed had an address', () => pack('darwin-arm64', zip, { url: `/download/v1.151.0.6/${zip}` }), 'darwin-arm64.json leads to /download/'],
		['with two versions', () => pack('win32-x64-user', 'LV24VSCUserSetup-x64-1.151.0.7.exe', { release: 7 }), 'one release is one version of one commit, found 1.151.0.6, 1.151.0.7'],
		['with two commits', () => pack('win32-x64-user', setup, { version: 'cd'.repeat(20) }), 'one release is one version of one commit'],
		['with a pre-release', () => pack('darwin-arm64', zip, { prerelease: true, productVersion: '1.151.0-insider' }), 'darwin-arm64.json: productVersion "1.151.0-insider", prerelease true of a stable release expected'],
		['with an entry that is no entry', () => writeFileSync(join(packages, 'darwin-arm64.json'), '<html>'), 'darwin-arm64.json is not a JSON object'],
		['with fields of another type', () => pack('darwin-arm64', zip, { release: '6', version: [commit], timestamp: -1 }), 'release "6", timestamp -1'],
	];
	for (const [name, damage, message] of refused) {
		test(name, async () => {
			pack('darwin-arm64', zip);
			damage();
			await expect(releaseOf(packages)).rejects.toThrow(message);
		});
	}

	test('with a link, which could lead out of it', async () => {
		pack('darwin-arm64', zip);
		mkdirSync(join(root, 'outside'));
		// A junction needs no right on Windows, a link to a file does.
		symlinkSync(join(root, 'outside'), join(packages, 'win32-x64.json'), 'junction');
		await expect(releaseOf(packages)).rejects.toThrow('win32-x64.json is a link');
	});

	test('without packages', async () => {
		await expect(releaseOf(packages)).rejects.toThrow('no packages');
	});
});

test('a version that is not above the published one is refused', async () => {
	pack('darwin-arm64', zip);
	for (const version of ['1.151.0.6', '1.151.0.10', '1.152.0.1', '2.0.0.1']) {
		await expect(releaseOf(packages, published(version))).rejects.toThrow(`version 1.151.0.6 is not above the published ${version}`);
	}
	expect((await releaseOf(packages, published('1.150.9.12'))).list.version).toBe('1.151.0.6');
});

test('only a macOS package names the team that signed it', async () => {
	pack('darwin-arm64', zip);
	pack('win32-x64-user', setup);

	const { list } = await releaseOf(packages, published('1.151.0.5', 'darwin-arm64'), 'AB12CD34EF');

	expect(list.files.map(file => file.team)).toEqual(['AB12CD34EF', undefined]);
	for (const wrong of ['', 'ab12cd34ef', 'AB12CD34E', 'not set']) {
		await expect(releaseOf(packages, undefined, wrong)).rejects.toThrow('is not an Apple Team ID');
	}
});

test('a signed macOS app is not followed by an unsigned one or by one of another team', async () => {
	pack('darwin-arm64', zip);
	const previous = published('1.151.0.5', 'darwin-arm64');
	previous.files[0].team = 'AB12CD34EF';
	await expect(releaseOf(packages, previous)).rejects.toThrow('is signed by AB12CD34EF and takes no update from a build without a Developer ID');
	await expect(releaseOf(packages, previous, 'ZZ12CD34EF')).rejects.toThrow('takes no update from ZZ12CD34EF');
	expect((await releaseOf(packages, previous, 'AB12CD34EF')).list.files[0].team).toBe('AB12CD34EF');
});

test('versions are compared as numbers, and only whole ones', () => {
	expect(isNewer('1.151.0.10', '1.151.0.9')).toBe(true);
	expect(isNewer('1.151.0.9', '1.151.0.9')).toBe(false);
	expect(() => isNewer('1.151.0', '1.151.0.9')).toThrow('not a version of four numbers');
});

test('the last list has to be ours', () => {
	const path = join(root, 'previous.json');
	writeFileSync(path, JSON.stringify(published('1.151.0.5')));
	expect(previousList(path).version).toBe('1.151.0.5');
	for (const other of ['Not Found', '[]', '{"version":"1.151.0.5","files":[]}', '{"schema":1,"version":"next","files":[]}']) {
		writeFileSync(path, other);
		expect(() => previousList(path)).toThrow('previous.json is not');
	}
});

test('the feed gets a folder of its own', () => {
	const feed = new Map([['editor.json', '{}\n']]);
	const folder = join(root, 'feed');
	expect(() => writeFeed(packages, packages, feed)).toThrow('needs its own folder');
	writeFeed(folder, packages, feed);
	writeFeed(folder, packages, feed);
	expect(readFileSync(join(folder, 'editor.json'), 'utf8')).toBe('{}\n');
	writeFileSync(join(folder, 'darwin-x64.json'), 'of an earlier release');
	expect(() => writeFeed(folder, packages, feed)).toThrow('holds other files: darwin-x64.json');
});

test('the command publishes every file, on the commit of the build', async () => {
	pack('darwin-arm64', zip);
	const command = publishCommand(await releaseOf(packages), 'packages', 'feed');
	expect(command).toContain(`gh release create v1.151.0.6 --repo LevapVeeskela/lv24-VSC --target ${commit} --latest`);
	for (const file of [`packages/${zip}`, 'feed/darwin-arm64.json', 'feed/editor.json']) {
		expect(command).toContain(`"${file}"`);
	}
});

test('a commit with workflows is told from one without', () => {
	const git = (...args: string[]) => Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args], { cwd: root }).stdout.toString().trim();
	git('init', '-q');
	writeFileSync(join(root, 'a'), '');
	git('add', 'a');
	git('commit', '-qm', 'a');
	const without = git('rev-parse', 'HEAD');
	mkdirSync(join(root, '.github/workflows'), { recursive: true });
	writeFileSync(join(root, '.github/workflows/windows.yml'), 'on: push');
	git('add', '.github');
	git('commit', '-qm', 'b');

	expect(workflowsOf(without, root)).toEqual([]);
	expect(workflowsOf(git('rev-parse', 'HEAD'), root)).toEqual(['.github/workflows/windows.yml']);
	expect(workflowsOf(commit, root)).toBeUndefined();
});

describe('the program', () => {
	const run = (...args: string[]) => {
		const { exitCode, stdout, stderr } = Bun.spawnSync(['bun', join(import.meta.dir, 'feed.ts'), ...args], { cwd: root });
		return { exitCode, stdout: stdout.toString(), stderr: stderr.toString() };
	};

	test('writes the feed and prints the command, and publishes nothing', () => {
		pack('darwin-arm64', zip);
		const { exitCode, stdout } = run('packages', 'feed', '--first');
		expect(exitCode).toBe(0);
		expect(readdirSync(join(root, 'feed')).sort()).toEqual(['darwin-arm64.json', 'editor.json']);
		expect(stdout).toContain(`does not know ${commit}`);
		expect(stdout).toContain('gh release create v1.151.0.6');
		expect(stdout).toContain('no --mac-team');
		expect(run('packages', 'feed', '--first', '--mac-team', 'AB12CD34EF').stdout).not.toContain('no --mac-team');
		expect(readFileSync(join(root, 'feed/editor.json'), 'utf8')).toContain('"team": "AB12CD34EF"');
	});

	test('wants to know the last release or that there is none', () => {
		pack('darwin-arm64', zip);
		writeFileSync(join(root, 'previous.json'), JSON.stringify(published('1.151.0.6')));
		expect(run('packages', 'feed').stderr).toContain('--first');
		expect(run('packages', 'feed', '--first', '--previous', 'previous.json').exitCode).toBe(1);
		expect(run('packages', 'feed', '--previous').exitCode).toBe(1);
		expect(run('packages', 'feed', '--previous', 'previous.json').stderr).toContain('is not above the published 1.151.0.6');
		expect(existsSync(join(root, 'feed'))).toBe(false);
	});
});
