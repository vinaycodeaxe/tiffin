#!/usr/bin/env node
// Writes apps/web/licenses/notices/harper.js/ for the Rust crates compiled into Harper's slim WebAssembly
// build, which the npm package doesn't list. Run it again when harper.js is updated:
//
//   curl -L https://github.com/Automattic/harper/archive/refs/tags/v<version>.tar.gz | tar xz
//   node tools/harper/notices.mjs harper-<version>
//
// Needs cargo with the wasm32-unknown-unknown target. MPL-2.0 crates also need an entry in
// apps/web/src/lib/copyleft.json; the script lists them.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const source = resolve(process.argv[2] ?? "");
if (!existsSync(join(source, "harper-wasm/Cargo.toml")))
  throw new Error(
    "Usage: node tools/harper/notices.mjs <folder with Harper’s source>",
  );
const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const cargo = (...args) =>
  execFileSync("cargo", args, {
    cwd: source,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });

const target = "wasm32-unknown-unknown";
const { packages } = JSON.parse(
  cargo(
    "metadata",
    "--locked",
    "--format-version",
    "1",
    "--filter-platform",
    target,
  ),
);
const version = packages.find((p) => p.name === "harper-wasm").version;
// Build scripts and procedural macros run on the build machine, so they aren't in the file.
const linked = [
  ...new Set(
    cargo(
      ...[
        "tree",
        "--locked",
        "-p",
        "harper-wasm",
        "--no-default-features",
        "--target",
        target,
      ],
      ...["-e", "normal,no-proc-macro", "--prefix", "none", "-f", "{p}"],
    )
      .split("\n")
      .map((line) => /^(\S+) v(\S+)/.exec(line)?.slice(1, 3).join("@"))
      .filter(Boolean),
  ),
]
  .map((id) => packages.find((p) => `${p.name}@${p.version}` === id))
  .filter((p) => p.source);

const files = (dir) =>
  readdirSync(dir).filter((f) =>
    /^(?:un)?licen[cs]e|^copying|^copyright|^notice/i.test(f),
  );
const repo = (p) =>
  (p.repository ?? "").replace(/(?:\.git|\/tree\/.*|\/)$/, "");
/** Where a crate offers a choice, Tiffin uses it under MIT. */
function texts(p) {
  const dir = dirname(p.manifest_path);
  const all = files(dir);
  const mit = /\bMIT\b/.test(p.license)
    ? all.filter((f) => /mit/i.test(f))
    : [];
  const chosen = mit.length
    ? [...mit, ...all.filter((f) => /^(?:copyright|notice)|unicode/i.test(f))]
    : all;
  return [...new Set(chosen)].map((f) =>
    readFileSync(join(dir, f), "utf8").trim(),
  );
}
/** Some crates in a larger project are published without its licence file. */
const NO_FILE = {
  "embassy-futures":
    "https://raw.githubusercontent.com/embassy-rs/embassy/embassy-futures-v0.1.2/LICENSE-MIT",
};
async function licence(p) {
  const own = texts(p);
  if (own.length) return own;
  const sibling = linked.find(
    (q) =>
      q !== p && repo(q) === repo(p) && files(dirname(q.manifest_path)).length,
  );
  if (sibling) return texts(sibling);
  if (!NO_FILE[p.name])
    throw new Error(`${p.name} ${p.version} comes without a licence file`);
  return [(await (await fetch(NO_FILE[p.name])).text()).trim()];
}

/** Licence text → the crates that come with it. */
const groups = new Map();
for (const p of linked) {
  const text = (await licence(p)).join("\n\n");
  groups.set(text, [...(groups.get(text) ?? []), p]);
}
const heading = (p) =>
  `${p.name} ${p.version}, ${p.license}\nSource: ${repo(p) || `https://crates.io/crates/${p.name}/${p.version}`}`;
const out = [
  `Rust crates compiled into harper_wasm_slim_bg.wasm, in harper.js ${version}`,
  `Source: https://github.com/Automattic/harper/tree/v${version} (harper-wasm without its default features)`,
  "",
  `Each crate's own source is at https://crates.io/crates/<name>/<version>. Tiffin uses those that offer a`,
  "choice of licences under MIT. Written by tools/harper/notices.mjs.",
];
for (const [text, crates] of [...groups].sort(([, a], [, b]) =>
  a[0].name.localeCompare(b[0].name),
))
  out.push("", "-".repeat(78), ...crates.map(heading), "", text);

const dir = join(root, "apps/web/licenses/notices/harper.js");
mkdirSync(dir, { recursive: true });
writeFileSync(
  join(dir, "rust-crates.txt"),
  `${out.join("\n").replace(/[ \t\r]+$/gm, "")}\n`,
);
console.log(`${linked.length} crates, ${groups.size} licence texts`);
for (const p of linked.filter(
  (p) => /MPL|GPL/.test(p.license) && !/\bMIT\b/.test(p.license),
))
  console.log(`Copyleft: ${p.name} ${p.version} (${p.license}), ${repo(p)}`);
