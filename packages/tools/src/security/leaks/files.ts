/** Which files are worth a look. Most of a project's folder is other people's code, pictures and what programs have made. */

/** What's in a file: read already, or to be read in parts because it's large. */
export type Data = Blob | Uint8Array<ArrayBuffer>;
export const sizeOf = (data: Data) => (data instanceof Uint8Array ? data.length : data.size);
export const readPart = async (data: Data, from = 0, to = sizeOf(data)): Promise<Uint8Array<ArrayBuffer>> =>
	data instanceof Uint8Array ? data.subarray(from, to) : new Uint8Array(await (from || to < data.size ? data.slice(from, to) : data).arrayBuffer());

/** Folders that hold what was installed or built, by name. A reader doesn't even open them. */
const FOLDERS = /^(?:node_modules|bower_components|jspm_packages|site-packages|dist-packages|__pycache__|\.venv|venv|virtualenv|\.tox|\.nox|\.mypy_cache|\.pytest_cache|\.ruff_cache|\.gradle|\.m2|\.cargo|\.yarn|\.pnpm-store|\.next|\.nuxt|\.svelte-kit|\.angular|\.turbo|\.parcel-cache|\.cache|\.terraform|\.bundle|Pods|Carthage|DerivedData|\.dart_tool|\.hg|\.svn|\.DS_Store|__MACOSX)$/;
/** Copies of other people's code that projects keep. */
const VENDORED = /(?:^|\/)(?:vendor\/(?:bundle|ruby|cache|github\.com|golang\.org|google\.golang\.org|gopkg\.in|k8s\.io|sigs\.k8s\.io|composer|symfony|laravel|guzzlehttp|monolog|doctrine|psr|phpunit)|[\w.]+-[\d.]+\.dist-info|[\w.-]+\.egg-info)(?:\/|$)/;
export const isSkippedFolder = (name: string, path = name) => FOLDERS.test(name) || VENDORED.test(`${path}/`);

/** Lists of versions with a checksum for each, which look random. */
const LOCKS = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|deno\.lock|composer\.lock|Gemfile\.lock|Cargo\.lock|Podfile\.lock|Package\.resolved|pubspec\.lock|mix\.lock|(?:poetry|Pipfile|uv|pdm|pixi|conda-lock|flake|packages|paket|gradle|buildscript-gradle)\.lock(?:\.json|file)?|packages\.lock\.json|go\.(?:sum|mod|work|work\.sum)|verification-metadata\.xml|\.terraform\.lock\.hcl|cabal\.project\.freeze|MODULE\.bazel\.lock|gradlew(?:\.bat)?|mvnw(?:\.cmd)?)$/i;
/** Pictures, sound, fonts, programs and packed files: there's no text in them to read. */
const NO_TEXT = /\.(?:png|jpe?g|gif|webp|avif|heic|heif|bmp|ico|icns|tiff?|psd|ai|eps|raw|svgz?|mp[34]|m4[av]|mov|avi|mkv|webm|wav|ogg|opus|flac|aac|woff2?|ttf|otf|eot|zip|gz|tgz|bz2|xz|zst|br|7z|rar|tar|jar|war|ear|apk|aab|ipa|dmg|iso|img|exe|dll|so|dylib|lib|a|o|obj|class|pyc|pyo|pyd|wasm|node|pdb|nupkg|whl|deb|rpm|msi|cab|pdf|docx?|xlsx?|pptx?|odt|ods|odp|epub|mo|gmo|glb|gltf|fbx|blend|onnx|pt|pth|h5|hdf5|npy|npz|pkl|parquet|arrow|sqlite3?|db3?|mdb|traineddata|tflite|safetensors|gguf|lottie|snap)$/i;
export const isSkippedFile = (path: string) => LOCKS.test(path) || NO_TEXT.test(path);

/** Files that hold private keys as a whole. Their content is packed, so the name has to do. */
const KEY_FILE = /(?:^|\/)(?!debug\.)[^/]+\.(?:p12|pfx|jks|keystore|bks|kdbx?|mobileprovision|pvk)$/i;
export const isKeyFile = (path: string) => KEY_FILE.test(path);

/** As Git decides: text has no byte 0 near its start. UTF-16, as Windows sometimes writes it, comes back as UTF-8. */
export function textOf(bytes: Uint8Array): Uint8Array | null {
	const code = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : '';
	if (code) return new TextEncoder().encode(new TextDecoder(code).decode(bytes));
	return bytes.subarray(0, 8000).includes(0) ? null : bytes;
}
