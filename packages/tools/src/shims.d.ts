declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
	const factory: () => unknown;
	export default factory;
}

declare module '*?url' {
	const url: string;
	export default url;
}

declare module '*.txt?raw' {
	const text: string;
	export default text;
}
