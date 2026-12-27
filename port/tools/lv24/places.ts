// Every place where RSCode's identity is written into the sources, with what LV24 VSC writes there instead.
// brand.ts applies the list. A place the upstream project moved or reworded makes it stop and name the file.
import brand from './brand.json';

export type Place =
	/** `find` stands in the file exactly `count` times; each becomes `to`. */
	| { kind: 'text'; file: string; find: string; to: string; count: number; since?: string }
	/** Every occurrence of `find` in the file, at least one, becomes `to`. */
	| { kind: 'every'; file: string; find: string; to: string; since?: string }
	/** The text from `from` through the next `through` goes away; `to` stays in its place as the proof that it did. */
	| { kind: 'cut'; file: string; from: string; through: string; to: string; since?: string }
	/** Top-level string keys of a JSON file: `replace` must be there, `add` may be new. */
	| { kind: 'json'; file: string; replace: Record<string, string>; add: Record<string, string>; since?: string }
	/** Our file over the upstream one, or our folder in place of the upstream one. `source` is relative to port/tools/lv24. */
	| { kind: 'copy'; file: string; source: string; since?: string }
	/** The folder goes away. */
	| { kind: 'remove'; file: string; since?: string };

const { product, identity, fileName, repository } = brand;
const name = product.nameLong;
const id = product.applicationName;
const bundle = product.darwinBundleIdentifier;
const folder = product.dataFolderName;
const [owner, repositoryName] = new URL(repository).pathname.slice(1).split('/');
const maintainer = `${name} <${owner}@users.noreply.github.com>`;

const text = (file: string, find: string, to: string, count = 1): Place => ({ kind: 'text', file, find, to, count });
const every = (file: string, find: string, to: string): Place => ({ kind: 'every', file, find, to });
const cut = (file: string, from: string, through: string, to: string): Place => ({ kind: 'cut', file, from, through, to });
const copy = (source: string, file: string): Place => ({ kind: 'copy', source: `assets/${source}`, file });
/** Places of a feature younger than the oldest release we build: they apply to a tree that has `marker`. */
const since = (marker: string, ...places: Place[]): Place[] => places.map(place => ({ ...place, since: marker }));

const app = 'native/crates/app/src';
const exthost = 'native/crates/exthost/src';
const config = 'native/crates/config';

const names: Place[] = [
	{ kind: 'json', file: 'port/product.json', replace: product, add: identity },
	text('NOTICE.txt', 'RSCode\nCopyright (c) 2026 - present Artur Rok\n', [
		name,
		`${name} is a modified version of RSCode (https://github.com/rokartur/rscode). Changed: the name, the icons, the identifiers, the data folders and the update feed; extensions are added. The changes are listed in port/tools/lv24/places.ts of ${repository}.`,
		`${name} is not affiliated with, endorsed by or sponsored by Microsoft Corporation or the authors of RSCode. "Visual Studio Code", "VS Code" and "RSCode" name the projects this one is derived from.`,
		'',
		'RSCode\nCopyright (c) 2026 - present Artur Rok\n',
	].join('\n')),
];

const dataFolders: Place[] = [
	// The first start neither moves nor reads another editor's data: the settings import asks first.
	text(`${app}/main.rs`, 'let dir = home.join(".rscode");\n            move_legacy_user_data(&home.join(".vsrustium"), &dir)?;\n            dir\n', `home.join("${folder}")\n`),
	text(`${app}/main.rs`, 'lives in ~/.rscode,', `lives in ~/${folder},`),
	cut(`${app}/main.rs`, '/// The data folder of VSRustium, the port\'s name before RSCode,', '    assert!(legacy.is_dir() && dir.join("User/settings.json").is_file());\n    std::fs::remove_dir_all(&home).unwrap();\n}\n', `// ${name} moves no other editor's data folder (port/tools/lv24).\n`),
	every(`${app}/main.rs`, '.vscode-gpui-shared', identity.sharedDataFolderName),
	text(`${app}/output/log_levels.rs`, '".rscode/argv.json"', `"${folder}/argv.json"`),
	text(`${app}/portable.rs`, 'unwrap_or("rscode")', `unwrap_or("${id}")`),
	...since(`${exthost}/stores/static_registry.rs`, text(`${exthost}/stores/static_registry.rs`, '".rscode/registries"', `"${folder}/registries"`)),
	// A project's own folder beside .vscode.
	text(`${config}/src/service.rs`, 'pub const FOLDER_CONFIG_DIRS: [&str; 3] = [".vscode", ".vsrustium", ".rscode"];', `pub const FOLDER_CONFIG_DIRS: [&str; 2] = [".vscode", "${folder}"];`),
	text(`${config}/src/service.rs`, ' `.vsrustium`\n/// is the folder of the port\'s name before RSCode.\n', `\n/// \`${folder}\` is ${name}'s own; RSCode's folder is not read.\n`),
	text(`${config}/src/service.rs`, '`.rscode` when that folder exists, else `.vsrustium`, else `.vscode`.', `\`${folder}\` when that folder exists, else \`.vscode\`.`),
	text(`${config}/src/service.rs`, '[".rscode", ".vsrustium"].map(|dir| folder.join(dir)).into_iter().find(|dir| dir.is_dir())', `Some(folder.join("${folder}")).filter(|dir| dir.is_dir())`),
	cut(`${config}/src/service.rs`, '    #[test]\n    fn a_vsrustium_folder_is_read_and_written_until_an_rscode_folder_exists() {', 'Some(json!("rscode")));\n    }\n', `    // ${name} reads neither .vsrustium nor RSCode's folder (port/tools/lv24).\n`),
	every(`${config}/src/service.rs`, '.rscode', folder),
	every(`${app}/extension_recommendations/tests.rs`, '".rscode"', `"${folder}"`),
	every('port/patches/extensions-configuration-editing.patch', '/.rscode/', `/${folder}/`),
];

const importRscodeTest = `#[test]
fn offers_rscode_and_leaves_its_folder_alone() {
    let home = std::env::temp_dir().join(format!("app-settings-import-rscode-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&home);
    std::fs::create_dir_all(home.join(".rscode/User")).unwrap();
    std::fs::write(home.join(".rscode/User/settings.json"), r#"{ "editor.fontSize": 17 }"#).unwrap();
    let sources = sources_in(&home, &home.join("app-data"));
    let size = read(&sources[0]).settings["editor.fontSize"].clone();
    let kept = home.join(".rscode/User/settings.json").is_file();
    std::fs::remove_dir_all(&home).unwrap();
    assert_eq!(sources.iter().map(|source| source.name).collect::<Vec<_>>(), ["RSCode"]);
    assert_eq!((size, kept), (json!(17), true));
}

`;

const settingsImport: Place[] = [
	text(`${app}/settings_import.rs`, 'source("VSCodium", "VSCodium", ".vscode-oss", ".vscode-oss-shared")', 'source("VSCodium", "VSCodium", ".vscode-oss", ".vscode-oss-shared"), Source { name: "RSCode", user_dir: home.join(".rscode/User"), extensions_dir: home.join(".rscode/extensions"), shared_dir: home.join(".vscode-gpui-shared") }'),
	every(`${app}/workbench/settings_import.rs`, 'Cursor or VSCodium', 'Cursor, VSCodium or RSCode'),
	every(`${app}/workbench/user_data_profile.rs`, 'Cursor or VSCodium', 'Cursor, VSCodium or RSCode'),
	text(`${app}/settings_import/tests.rs`, '#[test]\nfn reads_vs_code_without_the_removed_features() {', `${importRscodeTest}#[test]\nfn reads_vs_code_without_the_removed_features() {`),
];

const system: Place[] = [
	text(`${app}/policy.rs`, '"com.rokartur.rscode"', `"${bundle}"`),
	every(`${app}/policy/windows.rs`, '{WATCHED_PATH}\\Microsoft\\{}", crate::product::name_short()', '{WATCHED_PATH}\\{}", crate::policy::BUNDLE_IDENTIFIER'),
	text(`${app}/policy/windows.rs`, '`Software\\Policies\\Microsoft\\<win32RegValueName>`', '`Software\\Policies\\<BUNDLE_IDENTIFIER>`'),
	text(`${app}/policy/windows.rs`, ' The port\'s registry value name is its `nameShort`, as code.iss names it.', ' The key is our own: `Microsoft` holds the policies of VS Code.'),
	text(`${app}/policy/linux.rs`, '"/etc/vscode/policy.json"', `"/etc/${id}/policy.json"`),
	every(`${app}/policy/tests.rs`, 'com.rokartur.rscode', bundle),
	// A second start finds the first by this name; the data folder's hash alone would join RSCode's on a shared --user-data-dir.
	text(`${app}/launch.rs`, 'pipe\\{scope}-{version}-main-sock', `pipe\\${id}-{scope}-{version}-main-sock`),
	text(`${app}/launch.rs`, 'pipe\\bce52311-1.147.0-main-sock', `pipe\\${id}-bce52311-1.147.0-main-sock`),
	text(`${app}/launch.rs`, 'format!("vscode-{}-{name}", socket_scope(user_data))', `format!("${id}-{}-{name}", socket_scope(user_data))`),
	every(`${app}/power/windows.rs`, 'RSCodePowerMonitorHostWindow', `${fileName}PowerMonitorHostWindow`),
	every('port/tools/translation/translation-files-review.ts', 'RSCodePowerMonitorHostWindow', `${fileName}PowerMonitorHostWindow`),
	every(`${app}/system_wide_keybindings/windows.rs`, 'RSCodeGlobalShortcuts', `${fileName}GlobalShortcuts`),
	every(`${app}/webview/windows.rs`, 'RSCodeWebviewHost', `${fileName}WebviewHost`),
	every(`${app}/file_dialog/macos.rs`, 'RSCodeFileDialogFormatHandler', `${fileName}FileDialogFormatHandler`),
	text(`${app}/webview/linux.rs`, 'http://rscode:{proxy_token}', `http://${id}:{proxy_token}`),
	text(`${app}/webview/linux.rs`, 'format!("rscode:{token}")', `format!("${id}:{token}")`),
	text(`${app}/webview/linux.rs`, 'realm=\\"rscode\\"', `realm=\\"${id}\\"`),
	text(`${app}/webview/linux.rs`, '.join("rscode")', `.join("${id}")`),
	every(`${app}/webview/linux/press_order.rs`, 'rscodePress', `${id}Press`),
	text(`${app}/webview/linux/press_order.rs`, '"rscode-press"', `"${id}-press"`),
	text(`${app}/workbench.rs`, 'rscode-letterpress-', `${id}-letterpress-`),
	text(`${app}/workbench/activity.rs`, 'rscode-progress-badge-', `${id}-progress-badge-`),
	text(`${app}/workbench/terminal_host.rs`, '{user}-rscode-zsh', `{user}-${id}-zsh`),
	text(`${app}/workbench/settings_editor_view.rs`, 'rscode://settings/', `${product.urlProtocol}://settings/`),
	text(`${exthost}/session.rs`, 'URL_PROTOCOL: &str = "rscode"', `URL_PROTOCOL: &str = "${product.urlProtocol}"`),
	text(`${exthost}/session.rs`, '"scheme": "rscode"', `"scheme": "${product.urlProtocol}"`),
	text(`${exthost}/request/windows.rs`, 'wide("RSCode")', `wide("${name}")`),
	text(`${exthost}/request/macos.rs`, 'com.rscode.ProxyResolver', `${bundle}.ProxyResolver`),
	// Upstream keeps VS Code OSS's names here, so its passwords share one Keychain or Credential Manager entry with ours.
	every(`${exthost}/main_thread_secret_state.rs`, 'Code - OSS Secret Storage', brand.secretStorageService),
	text(`${app}/workbench/proxy_auth.rs`, 'Code - OSS Proxy Credentials', brand.proxyCredentialService),
	// The bundle's executable on macOS; Cargo's own `rscode` stays (README.md, "Names that stay").
	every(`${exthost}/lib.rs`, 'Contents/MacOS/rscode', `Contents/MacOS/${id}`),
];

const checkTeam = `/// What \`verify_signature\` would refuse after the download: an installed bundle signed ad hoc, without a Team ID, cannot
/// vouch for any update. One without a signature is left to \`verify_signature\`.
#[cfg(any(target_os = "macos", test))]
pub fn check_team(installed: &Path) -> anyhow::Result<()> {
    if matches!(signing_identity(installed), Ok((_, None))) {
        bail!(
            "{} is not signed with a Developer ID, so it does not update itself. Install the new version by hand from {}",
            crate::product::name_long(),
            crate::product::get("downloadUrl").as_str().unwrap_or_default()
        );
    }
    Ok(())
}

`;

const checkTeamTest = `#[cfg(target_os = "macos")]
#[test]
fn an_ad_hoc_signed_app_refuses_an_update_before_the_download() {
    let app = bundle(&scratch("team"), "${bundle}");
    assert!(check_team(&app).unwrap_err().to_string().contains("not signed with a Developer ID"));
}

#[test]
fn an_app_without_a_signature_is_left_to_the_full_check() {
    check_team(&app_with(&scratch("unsigned"), "Unsigned.app", "N")).unwrap();
}

`;

const updates: Place[] = [
	text(`${config}/src/registry.rs`, 'The updates are fetched from the GitHub releases of RSCode.', `The updates are fetched from the GitHub releases of ${name}.`),
	// A Mac build without a Developer ID can never verify an update (`verify_signature`). Without this it would download one every hour and throw it away.
	text(`${app}/update.rs`, '    parse_feed(&url, status, &body, &config.build)\n}', `    let update = parse_feed(&url, status, &body, &config.build)?;\n    #[cfg(target_os = "macos")]\n    if update.is_some() {\n        install::check_team(&config.bundle)?;\n    }\n    Ok(update)\n}`),
	text(`${app}/update/install.rs`, '/// `Identifier` and `TeamIdentifier` of `codesign -dv` (none for "not set").\n', `${checkTeam}/// \`Identifier\` and \`TeamIdentifier\` of \`codesign -dv\` (none for "not set").\n`),
	text(`${app}/update/install/tests.rs`, '#[test]\nfn a_vsrustium_install_accepts_only_its_rscode_successor_from_the_same_team() {', `${checkTeamTest}#[test]\nfn no_other_bundle_id_is_accepted_as_a_successor() {`),
	text(`${app}/update/install.rs`, '/// The bundle id the port shipped as VSRustium, and the one it ships as since it was renamed RSCode.', `/// ${name} has had one bundle id: no other one's successor is accepted.`),
	text(`${app}/update/install.rs`, '("com.rokartur.vsrustium", "com.rokartur.rscode")', `("${bundle}", "${bundle}")`),
	text(`${app}/update/install.rs`, 'the installed bundle\'s, except that a\n/// VSRustium install accepts its RSCode successor, still pinned to the same certificate and Team ID.', 'the installed bundle\'s, except for a\n/// renamed one (`RENAMED_BUNDLE_ID`), still pinned to the same certificate and Team ID.'),
	cut(`${app}/update/install/tests.rs`, '    let requirement = r#"identifier "com.rokartur.vsrustium" and', '"com.example.other"), same);\n', '    // Neither an installed nor an offered bundle of another editor changes what is accepted.\n'),
	text(`${app}/update/install/tests.rs`, '    let rscode = r#"identifier "com.rokartur.rscode" and anchor apple generic"#;\n    assert_eq!(accepted_identity("com.rokartur.rscode", rscode, "com.rokartur.vsrustium"), ("com.rokartur.rscode".to_owned(), rscode.to_owned()));', `    let own = r#"identifier "${bundle}" and anchor apple generic"#;\n    for candidate in ["com.rokartur.rscode", "com.rokartur.vsrustium", "${bundle}"] {\n        assert_eq!(accepted_identity("${bundle}", own, candidate), ("${bundle}".to_owned(), own.to_owned()));\n    }`),
	text(`${app}/update/tests.rs`, 'Some("https://github.com/rokartur/rscode/releases/latest")', `Some("${product.downloadUrl}")`),
	text(`${app}/update/tests.rs`, '"RSCodeSetup-bbbb.exe"', `"${name}Setup-bbbb.exe"`),
];

const texts: Place[] = [
	text(`${app}/workbench/update.rs`, 'unwrap_or("RSCode")', `unwrap_or("${name}")`),
	every(`${app}/workbench/walkthrough_part/vs_code_editor_walkthrough.md`, 'RSCode', name),
	every(`${app}/argv/help-80.txt`, 'RSCode', name),
	every(`${app}/argv/help-80.txt`, 'rscode', id),
	every(`${app}/argv/help-chat-60.txt`, 'RSCode', name),
	every(`${app}/argv/help-chat-60.txt`, 'rscode', id),
	text(`${exthost}/lib.rs`, 'which RSCode then uses, or start RSCode with --node', `which ${name} then uses, or start ${name} with --node`),
	...since(`${app}/workbench/rscode_wasm.rs`,
		every(`${app}/workbench/extension_editor.rs`, 'Not available in RSCode', `Not available in ${name}`),
		text(`${app}/workbench/workspace_recommendations.rs`, 'RSCode recommends the', `${name} recommends the`),
		text(`${app}/zed_theme/family.json`, '"author": "RSCode"', `"author": "${name}"`),
		text(`${exthost}/stores/static_registry.rs`, 'Extension requires RSCode {engine}', `Extension requires ${name} {engine}`),
		every(`${exthost}/scan.rs`, 'RSCode WASM', `${name} WASM`),
		text(`${config}/port-settings.json`, 'A signed static RSCode index', 'A signed static extension index'),
	),
	text(`${config}/port-settings.json`, '"RSCode: the extension stores,', `"${name}: the extension stores,`),
	text(`${config}/port-settings.json`, '"RSCode: the look of the Dock icon.', `"${name}: the look of the Dock icon.`),
	text(`${config}/port-settings.json`, '"The RSCode icon: a slanted block cursor with two eyes on an orange background.", "Three slanted gradient bars, indented like lines of code, on a black background.", "The three bars on a cream background, black in dark mode."', `"The ${name} icon: a white prompt and a green dot on an orange background.", "An orange prompt and a green dot on a black background.", "An orange prompt and a green dot on a cream background, black in dark mode."`),
	// Upstream's dump of VS Code's settings names the development build.
	every(`${config}/core-settings.json`, 'Code - OSS Dev', name),
	every('port/node-pty/index.js', 'RSCode', name),
	...['id', 'nb', 'vi'].map(language => text(`port/extensions/language-pack-${language}/package.json`, 'translates the RSCode UI', `translates the ${name} UI`)),
];

const tests: Place[] = [
	text(`${app}/product.rs`, 'assert_eq!(super::name_long(), "RSCode");', `assert_eq!(super::name_long(), "${name}");`),
	text(`${app}/product.rs`, 'assert_eq!(super::name_short(), "RSCode");', `assert_eq!(super::name_short(), "${name}");`),
	text(`${app}/product.rs`, 'assert_eq!(super::get("urlProtocol"), "rscode");', `assert_eq!(super::get("urlProtocol"), "${product.urlProtocol}");`),
	text(`${app}/product.rs`, 'assert_eq!(super::get("darwinBundleIdentifier"), "com.rokartur.rscode");', `assert_eq!(super::get("darwinBundleIdentifier"), "${bundle}");`),
	text(`${app}/app_icon/tests.rs`, 'app_id(Some(name.clone()), true).as_deref(), Some("rscode")', `app_id(Some(name.clone()), true).as_deref(), Some("${product.linuxDesktopName.split('.').at(-1)}")`),
	every(`${app}/workbench/menubar/tests.rs`, 'RSCode', name),
	text(`${app}/workbench/text_files/tests.rs`, '(in RSCode)', `(in ${name})`),
	text(`${app}/diagnostics/tests.rs`, 'Version:          RSCode 1.', `Version:          ${name} 1.`),
	text(`${app}/diagnostics/tests.rs`, '\\t    10\\trscode"', `\\t    10\\t${id}"`),
	text(`${app}/workbench/trusted_publishers.rs`, '"RSCode has no control over', `"${name} has no control over`),
	text(`${app}/workbench/release_notes.rs`, '>RSCode 1.148.0</h1>', `>${name} 1.148.0</h1>`),
	text(`${app}/workbench/release_notes.rs`, '"# RSCode 1.148.0', `"# ${name} 1.148.0`),
	text(`${exthost}/session.rs`, '["appName"], "RSCode"', `["appName"], "${name}"`),
	text(`${exthost}/extension_management/tests.rs`, 'not compatible with RSCode', `not compatible with ${name}`),
	text(`${exthost}/extension_validator/tests.rs`, 'not compatible with RSCode', `not compatible with ${name}`),
];

const iss = 'port/tools/windows/code.iss';
const windows: Place[] = [
	text(iss, '{{96309A7C-9550-4B14-A754-BD1BA9B82DC8}', identity.win32arm64AppId),
	text(iss, '{{CD9DBE94-3332-47DC-BB79-B1254C595EE0}', identity.win32x64AppId),
	text(iss, '{{F8F0DCDE-7FF8-4EA7-ACCD-EC89BD74389B}', identity.win32arm64UserAppId),
	text(iss, '{{E0BD6F48-F8CA-41CD-B30A-442D302CE819}', identity.win32x64UserAppId),
	text(iss, 'AppPublisherURL=https://github.com/rokartur/rscode\n', `AppPublisherURL=${repository}\n`),
	text(iss, 'AppSupportURL=https://github.com/rokartur/rscode/issues\n', `AppSupportURL=${identity.reportIssueUrl}\n`),
	text(iss, 'AppUpdatesURL=https://github.com/rokartur/rscode/releases\n', `AppUpdatesURL=${product.releaseNotesUrl}\n`),
	text(iss, 'OutputBaseFilename={#NameShort}{#SetupName}', `OutputBaseFilename=${fileName}{#SetupName}`),
	text(iss, 'unrecognized RSCode installation', `unrecognized {#NameLong} installation`),
	text(iss, '; RSCode\'s user and system installers', `; ${name}'s user and system installers`),
	// Upstream accepts any folder with its kind of product.json: ours must not install over an RSCode one.
	text(iss, `      (Pos(#10#9 + '"target": "{#InstallTarget}"', Product) > 0) then exit;`, `      (Pos(#10#9 + '"applicationName": "{#ApplicationName}"', Product) > 0) and\n      (Pos(#10#9 + '"target": "{#InstallTarget}"', Product) > 0) then exit;`),
	text('port/tools/windows/user-setup', '`RSCode-win32-${arch}`', `\`${fileName}-win32-\${arch}\``),
	text('port/tools/windows/user-setup', '`${product.nameShort}UserSetup-', `\`${fileName}UserSetup-`),
	text('port/tools/windows/user-setup', "'rscode-setup-'", `'${id}-setup-'`),
	every('port/tools/windows/package-windows', 'RSCode-', `${fileName}-`),
	every('port/tools/windows/release.ts', 'RSCode', fileName),
	every('port/tools/windows/release.test.ts', 'RSCode', fileName),
	text('port/tools/windows/sign.ps1', 'RSCode-win32-x64/rscode.exe', `${fileName}-win32-x64/${id}.exe`),
	text('port/tools/windows/sign.ps1', '--name RSCode', `--name '${name}'`),
	every('port/tools/windows/sign.ps1', 'x64/RSCode', `x64/${fileName}`),
];

const linux: Place[] = [
	text('port/tools/linux/AppRun', '--title=RSCode', `--title='${name}'`),
	text('port/tools/linux/AppRun', '--title RSCode', `--title '${name}'`),
	text('port/tools/linux/AppRun', '--urgency=critical RSCode', `--urgency=critical '${name}'`),
	every('port/tools/linux/AppRun', 'RSCode', name),
	text('port/tools/linux/AppRun.test.ts', 'a compatible RSCode build', `a compatible ${name} build`),
	text('port/tools/linux/appimage', 'gh-releases-zsync|rokartur|rscode|$channel|RSCode-', `gh-releases-zsync|${owner}|${repositoryName}|$channel|${fileName}-`),
	text('port/tools/linux/appimage', 'homepage=https://github.com/rokartur/rscode', `homepage=${repository}`),
	text('port/tools/linux/appimage', 'X-AppImage-Name=RSCode', `X-AppImage-Name=${name}`),
	text('port/tools/linux/appimage.test.ts', 'gh-releases-zsync|rokartur|rscode|${channel}|RSCode-', `gh-releases-zsync|${owner}|${repositoryName}|\${channel}|${fileName}-`),
	every('port/tools/linux/appimage.test.ts', 'https://github.com/rokartur/rscode', repository),
	text('port/tools/linux/appimage.test.ts', "'X-AppImage-Name=RSCode'", `'X-AppImage-Name=${name}'`),
	text('port/tools/linux/appimage.test.ts', '`RSCode-${version}', `\`${fileName}-\${version}`),
	text('port/tools/linux/check-appimage-window', "'com\\.rokartur\\.rscode'", `'${product.linuxDesktopName.replaceAll('.', '\\.')}'`),
	every('port/tools/linux/check-appimage-window', 'RSCode', name),
	text('port/tools/linux/test-appimage', 'squashfs-root/rscode', `squashfs-root/${id}`),
	text('port/tools/linux/code.appdata.xml', 'https://github.com/rokartur/rscode', repository),
	text('port/tools/linux/code.spec.template', 'https://github.com/rokartur/rscode', repository),
	text('port/tools/linux/deb', 'RSCode <rokartur@users.noreply.github.com>', maintainer),
	text('port/tools/linux/deb', 'https://github.com/rokartur/rscode', repository),
	text('port/tools/linux/pacman', 'RSCode <rokartur@users.noreply.github.com>', maintainer),
	text('port/tools/linux/pacman', 'https://github.com/rokartur/rscode', repository),
	every('port/tools/linux/package-linux', 'RSCode-', `${fileName}-`),
	text('port/tools/linux/store-packages', '`RSCode-${version}', `\`${fileName}-\${version}`),
	text('port/tools/linux/store-packages', 'io.github.rokartur.rscode', bundle),
	text('port/tools/linux/store-packages', 'description: RSCode runs', `description: ${name} runs`),
	text('port/tools/linux/store-packages.test.ts', 'io.github.rokartur.rscode', bundle),
	text('port/tools/linux/store-packages.test.ts', '`RSCode-${version}', `\`${fileName}-\${version}`),
];

const mac = 'port/tools/macos/package-app';
const macos: Place[] = [
	every(mac, 'RSCode.app', `${name}.app`),
	every(mac, 'MacOS/rscode', `MacOS/${id}`),
	text(mac, "replaceAll('@@NAME@@', 'rscode')", `replaceAll('@@NAME@@', '${id}')`),
	text(mac, "CFBundleExecutable: 'rscode'", `CFBundleExecutable: '${id}'`),
	text(mac, 'Copyright (C) RSCode contributors and Microsoft Corporation.', `Copyright (C) ${name}, RSCode contributors and Microsoft Corporation.`),
	text(mac, '`RSCode-${displayVersion(product)}', `\`${fileName}-\${displayVersion(product)}`),
	text(mac, '-D app=${out} RSCode ${dmg}', '-D app=${out} ${product.nameLong} ${dmg}'),
	text('port/tools/macos/release-dmg', '"app=$work/RSCode.app" RSCode "$work/RSCode.dmg"', `"app=$work/${name}.app" '${name}' "$work/${fileName}.dmg"`),
	every('port/tools/macos/release-dmg', '$work/RSCode.dmg', `$work/${fileName}.dmg`),
	every('port/tools/macos/release-dmg', '/RSCode.app', `/${name}.app`),
	every('port/tools/macos/macos-sign', 'RSCode.app', `${name}.app`),
	every('port/tools/checks/app-smoke', 'RSCode.app', `${name}.app`),
	every('port/tools/checks/app-smoke', 'MacOS/rscode', `MacOS/${id}`),
];

const images: Place[] = [
	copy('AppIcon.ico', 'port/AppIcon.ico'),
	copy('AppIcon.png', 'port/AppIcon.png'),
	copy('icon.png', 'port/assets/icon.png'),
	copy('wizard.bmp', 'port/assets/wizard.bmp'),
	copy('wizard-small.bmp', 'port/assets/wizard-small.bmp'),
	copy('dmg.png', 'port/assets/dmg.png'),
	copy('dmg@2x.png', 'port/assets/dmg@2x.png'),
	copy('letterpress.svg', `${app}/workbench/letterpress.svg`),
	...['AppIcon', 'AppIconBars', 'AppIconBarsCream'].map(icon => copy(`${icon}.icon`, `port/${icon}.icon`)),
];

// A release takes only port/tools/lv24 from this branch. Apply these to the tag's own packager.
const appFiles = 'port/tools/package/app-files.ts';
const packager: Place[] = [
	text(appFiles, "import { vscodeSrc }", "import { nativeBuildFile } from '../lv24/native-build.ts';\nimport { vscodeSrc }"),
	text(appFiles, 'const shipped = (source: string) => !otherPlatform.test(source)', 'const shipped = (source: string) => !nativeBuildFile(source) && !otherPlatform.test(source)'),
	text(appFiles, 'filter: source => !skipped.test(', 'filter: source => !nativeBuildFile(source) && !skipped.test('),
	text(appFiles, 'filter: source => shipsFetchedFile(', 'filter: source => !nativeBuildFile(source) && shipsFetchedFile('),
	text(appFiles, "filter: source => !source.endsWith('.test.ts')", "filter: source => !nativeBuildFile(source) && !source.endsWith('.test.ts')"),
];

const workflows: Place[] = [
	// They run upstream's release on push, tag and schedule. A tag runs the files it holds, so without them it runs nothing.
	{ kind: 'remove', file: '.github/workflows' },
];

export const places: Place[] = [...names, ...dataFolders, ...settingsImport, ...system, ...updates, ...texts, ...tests, ...windows, ...linux, ...macos, ...images, ...packager, ...workflows];

/** What a package is made of. brand.ts looks here for upstream names the list above missed. */
export const shipped = [
	'native/crates/*/*.{json,toml,rs}',
	'native/crates/*/src/**/*',
	'port/product.json',
	'port/{patches,extensions,node-pty}/**/*',
	'port/tools/{windows,linux,macos,package}/*',
];

export const notShipped: { files: RegExp; reason: string }[] = [
	{ files: /^port\/tools\/windows\/store[^/]*$/, reason: 'upstream\'s Microsoft Store listing; we have none' },
	{ files: /^port\/tools\/macos\/macos-signing-secrets$/, reason: 'puts upstream\'s signing secrets into upstream\'s repository' },
	{ files: /^port\/tools\/package\/test_install\.py$/, reason: 'tests of upstream\'s download page' },
	{ files: /^port\/tools\/linux\/(run|smoke|fixture\.ts|test-appimage|[^/]*Dockerfile)$/, reason: 'development containers and test data' },
];

/** Upstream names that stay, each with the reason. */
export const leftoverRules: { text: RegExp; reason: string }[] = [
	{ text: /rscode#\d+/g, reason: 'an issue of the upstream project' },
	{ text: /\brscode\.(apache|dotenv-intellisense|language-pack-\w+|theme|zed-support)\b/g, reason: 'the id of an upstream extension' },
	{ text: /"publisher": "rscode"/g, reason: 'the publisher of an upstream extension' },
	{ text: /engines\.rscode|\["rscode"\]|get\("rscode"\)|rscodeWasm/g, reason: 'a manifest field of upstream\'s extension format' },
	{ text: /\brscode_\w+|\b\w+_rscode_\w+|\brscode::\w*|\bmod rscode;|zed_extensions::rscode;|^rscode: String,/g, reason: 'a Rust name' },
	{ text: /name\("rscode-wasm"/g, reason: 'a thread name' },
	{ text: /temp_dir\(\)\.join\(format!\("rscode-[a-z-]+/g, reason: 'a test\'s temporary folder' },
	{ text: /^name = "rscode"|join\("rscode\.rc"\)|release\/rscode(\.exe)?/g, reason: 'Cargo\'s name of the binary; the packagers rename it' },
	{ text: /https:\/\/github\.com\/rokartur\/libghostty-rs/g, reason: 'the source of a dependency' },
	{ text: /name: "RSCode"|\.rscode\/(User|extensions)|Cursor, VSCodium or RSCode/g, reason: 'the settings import asks before it reads RSCode\'s data' },
	{ text: /RSCode contributors|the UI strings RSCode shows/g, reason: 'authorship' },
	{ text: /RSCODE_SIGNING_KEYCHAIN|vsrustium-notary|rscode\.entitlements|\/tmp\/rscode-|rscode-(sign|native|packages)[-.]/g, reason: 'a name only the build machine sees' },
];
