// Runs inside a built LV24 VSC: the names an extension sees, and our built-in extensions.
//   APP=<lv24vsc.exe> FIXTURE=../../tools/lv24/trial bash port/tools/linux/smoke
const assert = require('assert');
const vscode = require('vscode');
const { product } = require('../../brand.json');
const { extensions } = require('../../extensions.json');

const checks = {
	async 'the app names itself'() {
		assert.deepStrictEqual([vscode.env.appName, vscode.env.uriScheme], [product.nameLong, product.urlProtocol]);
	},
};
for (const { publisher, name, version, pending } of extensions) {
	if (pending) {
		console.log(`ok SKIPPED ${name}: ${pending}`);
		continue;
	}
	checks[`${name} ${version} activates with every command it contributes`] = async () => {
		const extension = vscode.extensions.getExtension(`${publisher}.${name}`);
		assert.strictEqual(extension?.packageJSON.version, version);
		await extension.activate();
		const known = new Set(await vscode.commands.getCommands(true));
		const commands = (extension.packageJSON.contributes?.commands ?? []).map(({ command }) => command);
		assert.deepStrictEqual(commands.filter(command => !known.has(command)), []);
	};
}

exports.run = async () => {
	let failed = 0;
	for (const [name, check] of Object.entries(checks)) {
		try {
			await check();
			console.log(`ok ${name}`);
		} catch (error) {
			failed++;
			console.log(`FAILED ${name}: ${error.message}`);
		}
	}
	if (failed) {
		throw new Error(`${failed} failed`);
	}
};
