// VS Code's build/.moduleignore leaves node-gyp output behind. The port also needs files
// such as socks/build/index.js, so do not exclude every folder called build.
const project = /(?:^|\/)build\/(?:config\.gypi|[^/]+\.(?:sln|vcxproj(?:\.(?:filters|user))?))$/i;
const intermediate = /(?:^|\/)build\/(?:Release|Debug|RelWithDebInfo|MinSizeRel)\/(?:obj(?:\.target)?(?:\/.*)?|[^/]+\.(?:obj|lib|exp|ilk|ipdb|iobj|recipe))$/i;

/** Used at copy time and independently on the paths in the finished package. */
export function nativeBuildFile(source: string): boolean {
	const file = source.replaceAll('\\', '/');
	// Debug databases also come beside language servers in prebuilt extensions.
	return /\.(?:pdb|iobj|ipdb)$/i.test(file) || project.test(file) || intermediate.test(file);
}
