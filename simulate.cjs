// Simulate the browser module table (seed words from dsh-client-web
// getStaticModules) and load the built bundle through the same factory
// handoff the kernel uses. Verifies: factory executes, exports carry
// {inject, apply}, and apply() registers without throwing.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const bundlePath = "C:/Users/kefengwei/.dsh/plugins/dsh-workbench/lib/client.js";
const code = fs.readFileSync(bundlePath, "utf8");

// Minimal stand-ins for the module-table seeds the bundle requires.
const reactStub = {
	useState: () => [undefined, () => {}],
	useEffect: () => {},
	useRef: () => ({ current: null }),
	useMemo: (fn) => fn(),
	createElement: () => ({})
};
const primitivesStub = { ReadBlock: () => null, DiffBlock: () => null };

const registered = {};
const moduleTable = {
	"react": reactStub,
	"@deepseek-ai/dsh-client-ui-primitives": primitivesStub
};

const sandbox = {
	window: {
		__ModuleLoader__: {
			load: ({ id, factory }) => {
				registered[id] = factory;
			}
		},
		require: undefined,
		monaco: undefined
	},
	document: {
		head: { append: () => {} },
		createElement: () => ({ dataset: {}, textContent: "", addEventListener: () => {}, remove: () => {}, setAttribute: () => {} }),
		querySelectorAll: () => [],
		addEventListener: () => {},
		removeEventListener: () => {}
	},
	console
};
sandbox.globalThis = sandbox;

vm.createContext(sandbox);
vm.runInContext(code, sandbox);

const ids = Object.keys(registered);
console.log("1. factory registered for:", ids.join(", "));

if (ids.length === 0) {
	console.log("FAIL: no factory registered");
	process.exit(1);
}

// Run the factory the way materialize() does; the factory RETURNS its
// module.exports (the kernel stores that return value as the record's
// exports — same contract as @deepseek-ai/dsh-client-ui-tool).
const factory = registered[ids[0]];
const fakeRequire = (spec) => {
	if (moduleTable[spec]) return moduleTable[spec];
	throw new Error(`require("${spec}") missed the module table`);
};
const exported = factory(fakeRequire);
console.log("2. exports keys:", Object.keys(exported).join(", "));
console.log("3. inject:", JSON.stringify(exported.inject));
console.log("4. apply is function:", typeof exported.apply === "function");

// Run apply() with a fake ctx that records slot registrations
const registrations = [];
const fakeCtx = {
	slots: {
		inject: (key, cb) => {
			console.log("5. slots.inject called for:", key);
			const result = cb();
			if (typeof result === "function") result();
			else for (const d of result || []) if (typeof d === "function") d();
		},
		register: (options, component) => {
			registrations.push({ options, component });
			console.log("   registered:", options.name, "key:", options.key, "priority:", options.priority);
			return () => {};
		}
	},
	plugin: (p) => {
		console.log("6. ctx.plugin called:", p && p.name);
		p.apply(fakeCtx);
	},
	effect: (fn, label) => {
		console.log("6b. ctx.effect called:", label);
		const disposer = fn();
		return typeof disposer === "function" ? disposer : () => {};
	}
};
try {
	exported.apply(fakeCtx);
	console.log("7. apply() ran without throwing");
} catch (e) {
	console.log("7. FAIL: apply() threw:", e.message);
	process.exit(1);
}
