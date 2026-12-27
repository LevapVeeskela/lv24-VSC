# LV24 VSC

LV24 VSC is RSCode under its own name, with our extensions built in. The fork keeps the upstream sources as they are: a release is a branch from an upstream tag, and the scripts of this folder turn that branch into LV24 VSC. Nothing is branded by hand, so a new upstream release merges without conflicts.

| File | What it is |
| --- | --- |
| [brand.json](brand.json) | Every name: product, command, data folder, bundle id, installer ids. The four installer ids are pinned and never change, or an update would install a second copy. |
| [places.ts](places.ts) | Every place in the sources where RSCode's identity is written, and what stands there instead. Also the upstream names that stay, each with the reason. |
| [assets](assets) | Our icons and installer images. `letterpress.svg` is the mark in one fill, the `.icon` folders are Icon Composer documents. |
| [brand.ts](brand.ts) | Applies the places to a tree. |
| [native-build.ts](native-build.ts) | Identifies native build files for the packager, built-in extension pins and the package check. |
| [brand-check.ts](brand-check.ts) | Looks for foreign names in a built package. The names that may stay are in [brand-allowed.ts](brand-allowed.ts), each with the reason. |
| [extensions.json](extensions.json) | Our built-in extensions, pinned by the SHA-256 of their file list. |
| [extensions.ts](extensions.ts) | Installs them into `port/extensions` from a local folder. |
| [feed.ts](feed.ts) | Checks the packages of a release, writes its update feed and prints the command that publishes them. |
| [trial](trial/tests/index.js) | Runs inside the built app: its names as an extension sees them, and our built-ins activate. |

## Make a release

Run the commands from the checkout root in Git Bash. The build itself needs the same tools as an upstream build and a checkout with LF line ends (`core.autocrlf=false`), and `VSCODE_SRC` names the VS Code tree if it is not `upstream/`.

1. Branch from the upstream tag and take this folder along. `bun port/tools/lv24/brand.ts --check` first tells whether every place still fits.

   ```bash
   git switch -c lv24/<version> <upstream tag>
   git checkout main -- port/tools/lv24 port/extensions/.gitignore
   ```

2. Brand the tree. A second run changes nothing.

   This also patches the tag's copy filters in `port/tools/package/app-files.ts`. Native build projects, generated configuration, object directories, linker output and debug symbols can contain local paths. The packager skips these files when copying dependencies, built-in and downloaded extensions, and `node-pty`. Runtime files such as `build/Release/*.node`, DLLs and JavaScript under `build` still ship.

   ```bash
   bun port/tools/lv24/brand.ts
   ```

3. Install our extensions. `--from` is the folder that holds the built ones; their code is not in this repository.

   ```bash
   bun port/tools/lv24/extensions.ts --from <ready folder>
   ```

4. Check and commit. The commit id goes into the package.

   ```bash
   bun test port/tools/lv24
   git add --all && git commit -m "chore(brand): LV24 VSC <version> [skip ci]"
   ```

5. Build. The extension host bundle holds `product.json`, so build it after branding, never before. Cargo's name of the binary stays `rscode`; the packager renames it.

   ```bash
   bun port/tools/build/build-exthost
   (cd native && cargo build --release -p app --locked)
   bun port/tools/windows/package-windows
   bun port/tools/windows/user-setup
   ```

6. Try the package.

   A `native build file` error means a copy step left a build artifact in the output. The check reports its relative path without reading its contents. Fix the copy step in `places.ts` and rebuild before publishing.

   ```bash
   bun port/tools/lv24/brand-check.ts native/target/LV24VSC-win32-x64 native/target/LV24VSCUserSetup-x64-<version>.exe
   export APP=native/target/LV24VSC-win32-x64/lv24vsc.exe
   bash port/tools/linux/smoke
   FIXTURE=../../tools/lv24/trial bash port/tools/linux/smoke
   ```

7. Make the update feed. Copy the packages of all platforms with the `<platform>.json` that each packager wrote beside them into one empty folder, and nothing else: no `-prerelease.json`, no disk image.

   ```bash
   gh release download --repo LevapVeeskela/lv24-VSC --pattern editor.json --output previous.json
   bun port/tools/lv24/feed.ts <packages> <feed> --previous previous.json
   ```

   The first release has no list before it: `--first` instead of `--previous`. The script asks no server and publishes nothing. It refuses a file that is not of this release, another hash or address than the packager wrote, and a version that is not above the published one: then raise `release` in `port/product.json` and build again.

   macOS packages signed with a Developer ID need `--mac-team <Team ID>`: the list then names the team, and the tray app installs the package after it finds the same team in its signature. Without it people on macOS install by hand.

8. Push the branch, then run the command that `feed.ts` printed. It puts the packages and the feed on one GitHub release and makes it the latest, which is where the installed apps look.

The Rust tests know the new names too: `cargo test -p app -p config -p exthost --locked` in `native`. On Windows they need a `TEMP` with a lowercase drive letter (`d:\tmp`), as in upstream's `windows.yml`.

## When a new release does not fit

`brand.ts` writes nothing and names each file and the text it did not find. Open the file, see what upstream made of the place, and correct it in `places.ts`. A new upstream name it reports with a line number needs a new place, or a rule in `leftoverRules` with the reason if the name is right there. A place of a feature that older releases lack goes into `since(<a file of that feature>, …)`.

`brand-check.ts` reports a foreign name with the text around it. Prefer a place over an exception: an entry of `brand-allowed.ts` is for names nobody meets or that the license asks for.

## Add or update a built-in extension

Build it, then pin what ships of it. `pack` copies the files into the ready folder, leaves out what the packager would drop, and writes the entry into `extensions.json`.

```bash
bun port/tools/lv24/extensions.ts pack <built extension> <ready folder>
```

Commit the manifest only. The extension's folder is in `port/extensions/.gitignore`: an extension from a closed repository, or one with addresses or keys in it, must not enter this public one. An entry with `pending` stops the build; `--allow-pending` builds without that extension and says so.

## What differs from RSCode

- LV24 VSC and RSCode run side by side: the data folder, the shared data, the channel between instances, the policies, the protocol, the stored secrets and the installer ids are its own.
- It neither moves nor reads the data of another editor by itself. The settings import of the first start offers RSCode beside VS Code, Cursor and VSCodium, and copies only after the user agrees.
- A project's own folder is `.lv24vsc`, read after `.vscode`. `.rscode` in a project is not read.
- Updates come from the GitHub releases of this repository. `updateUrl` in `brand.json` is the only place with the address; the upstream feed must not be set there: it would replace LV24 VSC with RSCode. Until the first release GitHub answers 404, which the app takes for "no update" and shows nothing.
- `editor.json` on a release lists all its packages with size and SHA-256. The LV24 tray app reads it to install and update the editor. A macOS build without a Developer ID is updated by hand, because there is no Team ID to check an update against: the editor and the tray app say so, download nothing and lead to the page of the release.
- The branded branch has no `.github/workflows`: a push or a tag runs the workflows of the pushed commit, so a release branch and its tag start none. `port/tools/ci/docs-check.ts` misses those files there; run it on `main`. Never push an upstream tag to this repository: its commit still has the workflows. Commits to `main` end with `[skip ci]`.

## Names that stay

- The Cargo package and binary, Rust modules and types, environment variables of the build tools and issue numbers in comments: nobody meets them in the product.
- Ids of upstream extensions (`rscode.*`), their publisher and the `rscode` field of extension manifests: settings and packs refer to them.
- `LICENSE.txt`, `NOTICE.txt`, the third-party notices and the authorship of translations: the licenses require them. `NOTICE.txt` also says that LV24 VSC is a modified version and is not affiliated with Microsoft or the authors of RSCode.
- The name of an editor the settings import reads from.
- Scripts we do not run: the Microsoft Store build, macOS signing secrets, the update check and the memory soak.
