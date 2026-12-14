// Build-time changes to LibreOffice's Emscripten glue (soffice.js), used by copy-vendor.mjs.
//
// 1. No code generated at run time. Embind normally builds its JS↔C++ call wrappers with `new Function`,
//    which Tiffin's content security policy forbids (no 'unsafe-eval', in pages and workers alike): the
//    engine would stop while registering its UNO bindings. Both generators are replaced with closures that
//    do the same work — Emscripten's own DYNAMIC_EXECUTION=0 variants, with per-call (re-entrant) state.
// 2. The thread pool is exported (Module.PThread), so the engine can keep started threads in reserve: a
//    browser only starts a new worker once its creator returns to its event loop, and LibreOffice blocks
//    the engine's worker while it waits for a thread — a thread it needs beyond the pool would never start.
// 3. An ES-module copy (soffice.mjs) for the engine's module worker, which can't importScripts(). The
//    classic soffice.js stays as the script of the engine's pthread workers.

/** Replaces the function that starts with `head` and ends with `tail` (exactly one, which must contain `expect`). */
function replaceFunction(text, head, tail, expect, replacement) {
	const start = text.indexOf(head);
	if (start < 0 || text.indexOf(head, start + 1) >= 0)
		throw new Error(`office glue: expected exactly one "${head}"`);
	const end = text.indexOf(tail, start);
	if (end < 0) throw new Error(`office glue: "${head}" doesn't end as expected`);
	const original = text.slice(start, end + tail.length);
	if (!original.includes(expect))
		throw new Error(
			`office glue: "${head}" changed (no "${expect}"): update scripts/office-glue.mjs`
		);
	return text.slice(0, start) + replacement + text.slice(end + tail.length);
}

/** craftInvokerFunction: calls from JavaScript into bound C++ functions and methods. */
const CRAFT_INVOKER = `function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc,isAsync){var argCount=argTypes.length;if(argCount<2){throwBindingError("argTypes array size mismatch! Must at least get return value and 'this' types!")}assert(!isAsync,"Async bindings are only supported with JSPI.");var isClassMethodFunc=argTypes[1]!==null&&classType!==null;var needsDestructorStack=usesDestructorStack(argTypes);var returns=argTypes[0].name!=="void";var expectedArgCount=argCount-2;var minArgs=getRequiredArgCount(argTypes);var invokerFn=function(...args){checkArgCount(args.length,minArgs,expectedArgCount,humanName,throwBindingError);var destructors=needsDestructorStack?[]:null;var wired=[cppTargetFunc];var thisWired;if(isClassMethodFunc){thisWired=argTypes[1]["toWireType"](destructors,this);wired.push(thisWired)}var argsWired=new Array(expectedArgCount);for(var i=0;i<expectedArgCount;++i){argsWired[i]=argTypes[i+2]["toWireType"](destructors,args[i]);wired.push(argsWired[i])}var rv=cppInvokerFunc(...wired);if(needsDestructorStack){runDestructors(destructors)}else{for(var i=isClassMethodFunc?1:2;i<argTypes.length;++i){var dtor=argTypes[i].destructorFunction;if(dtor!==null){dtor(i===1?thisWired:argsWired[i-2])}}}if(returns){return argTypes[0]["fromWireType"](rv)}};return createNamedFunction(humanName,invokerFn)}`;

/** __emval_get_method_caller: calls from C++ (emscripten::val) into JavaScript functions. */
const METHOD_CALLER = `function __emval_get_method_caller(argCount,argTypes,kind){argTypes>>>=0;var types=emval_lookupTypes(argCount,argTypes);var retType=types.shift();argCount--;var invokerFunction=function(obj,func,destructorsRef,args){var argN=new Array(argCount);var offset=0;for(var i=0;i<argCount;++i){argN[i]=types[i].readValueFromPointer(args+offset);offset+=types[i].argPackAdvance}var rv=kind===1?Reflect.construct(func,argN):func.apply(obj,argN);if(!retType.isVoid){return emval_returnValue(retType,destructorsRef,rv)}};var functionName=\`methodCaller<(\${types.map(t=>t.name).join(", ")}) => \${retType.name}>\`;return emval_addMethodCaller(createNamedFunction(functionName,invokerFunction))}`;

/** soffice.js without run-time code generation, with its thread pool exported. Throws if the glue isn't the version these patches expect. */
export function patchGlue(text) {
	let out = replaceFunction(
		text,
		'function craftInvokerFunction(',
		'return createNamedFunction(humanName,invokerFn)}',
		'newFunc(Function,args)(...closureArgs)',
		CRAFT_INVOKER
	);
	out = replaceFunction(
		out,
		'function __emval_get_method_caller(',
		'return emval_addMethodCaller(createNamedFunction(functionName,invokerFunction))}',
		'newFunc(Function,params)(...args)',
		METHOD_CALLER
	);
	const left = /newFunc\(Function|\bnew Function\b|\beval\(|setTimeout\(\s*["'`]/.exec(out);
	if (left) throw new Error(`office glue: still generates code at run time ("${left[0]}")`);
	const exportsAt = 'Module["ENV"]=ENV;';
	if (out.split(exportsAt).length !== 2 || !out.includes('var PThread={'))
		throw new Error(
			'office glue: its exports changed (no Module["ENV"] or PThread): update scripts/office-glue.mjs'
		);
	return out.replace(exportsAt, `${exportsAt}Module["PThread"]=PThread;`);
}

/**
 * The glue as an ES module: `createSoffice(Module)` runs it with that Module object (instead of a global)
 * and returns it. Module code is strict; the glue's `var Module` declarations bind to the parameter.
 */
export function esmGlue(safeText) {
	return `// LibreOffice WebAssembly glue (MPL-2.0; see NOTICE.txt) as an ES module.\nexport default function createSoffice(Module) {\n${safeText}\n;return Module;\n}\n`;
}

/** Licence and source notice shipped next to the glue (/vendor/libreoffice/NOTICE.txt). */
export function officeNotice() {
	return [
		"Tiffin's Office engine: LibreOffice compiled to WebAssembly.",
		'',
		'soffice.js and soffice.mjs come from the npm package @matbee/libreoffice-converter 2.7.2',
		'(https://github.com/matbeedotcom/libreoffice-document-converter), built from LibreOffice core,',
		'branch libreoffice-24-8 at d1c9e0e4e1ddeb24fe8f93e56860b3765043f8b1, with that project’s patches.',
		'Tiffin changes two functions of the Emscripten embind runtime so it runs without eval',
		'(apps/web/scripts/office-glue.mjs); soffice.mjs is the same code as an ES module.',
		'The engine binaries (soffice.wasm, soffice.data) download separately; their sources are listed',
		'next to them (libreoffice/24.8-2.7.2/SOURCE.txt at the pack host).',
		'',
		'License: Mozilla Public License 2.0 — https://mozilla.org/MPL/2.0/ — for LibreOffice; the',
		'Emscripten runtime is MIT-licensed; bundled third-party components keep their own licences',
		'(https://www.libreoffice.org/about-us/licenses/).',
		''
	].join('\n');
}
