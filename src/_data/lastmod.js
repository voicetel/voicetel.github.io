import { execSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { websiteHistory } from "../../tools/site-changes.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..");
const SRC = resolve(__dirname, "..");
const INCLUDES = resolve(SRC, "_includes");
const DATA_DIR = resolve(SRC, "_data");
const SAMPLES_DIR = resolve(INCLUDES, "samples");

// Files under _includes/ whose edits are presentational chrome, not content.
// Excluded from each page's dependency set so a base.njk or nav.njk edit
// does not bump every URL's <lastmod>.
const CHROME_PREFIXES = ["layouts/", "icons/", "partials/nav.njk", "partials/footer.njk"];

// Data files that carry cross-cutting chrome (URLs, nav config, social,
// footer copy). Almost every page references at least one site.* token, so
// auto-detecting site.json as a dep would bump every URL whenever any
// chrome field changes. Homepage content lives in landing.json so its
// changes are tracked independently.
const CHROME_DATA = new Set(["site"]);

const TEMPLATE_EXT = /\.(njk|md|11ty\.js|html)$/;
const INCLUDE_RE = /\{%-?\s*(?:extends|include|import|from)\s+["']([^"']+)["']/g;

function isChrome(absPath) {
	const rel = relative(INCLUDES, absPath);
	if (rel.startsWith("..")) return false;
	return CHROME_PREFIXES.some((p) => rel === p || rel.startsWith(p));
}

function walkIncludes(absPath, seen = new Set()) {
	if (seen.has(absPath)) return seen;
	seen.add(absPath);
	let body;
	try {
		body = readFileSync(absPath, "utf8");
	} catch {
		return seen;
	}
	INCLUDE_RE.lastIndex = 0;
	let m;
	while ((m = INCLUDE_RE.exec(body))) {
		const target = resolve(INCLUDES, m[1]);
		if (isChrome(target)) continue;
		walkIncludes(target, seen);
	}
	return seen;
}

function dataFileForName(name) {
	for (const ext of [".json", ".js"]) {
		const p = resolve(DATA_DIR, name + ext);
		try {
			statSync(p);
			return p;
		} catch {
			// not present, try next ext
		}
	}
	return null;
}

// Extract just the Nunjucks expression blocks from a template body so that
// data-file basenames mentioned in plain prose (e.g. "Customers are…" in
// legal copy, "Pricing varies…" in a sales page) don't false-positive as
// references to customers.json or pricing.json.
function nunjucksExpressions(body) {
	const out = [];
	const re = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g;
	let m;
	while ((m = re.exec(body))) out.push(m[0]);
	return out.join("\n");
}

function collectDataDeps(files) {
	const names = readdirSync(DATA_DIR)
		.filter((f) => /\.(json|js)$/.test(f))
		.map((f) => f.replace(/\.(json|js)$/, ""))
		.filter((n) => !CHROME_DATA.has(n) && n !== "lastmod" && n !== "datepublished");
	const referenced = new Set();
	for (const f of files) {
		let body;
		try {
			body = readFileSync(f, "utf8");
		} catch {
			continue;
		}
		const expressions = nunjucksExpressions(body);
		for (const name of names) {
			if (referenced.has(name)) continue;
			if (new RegExp(`\\b${name}\\b`).test(expressions)) referenced.add(name);
		}
	}
	const out = [];
	for (const name of referenced) {
		const p = dataFileForName(name);
		if (p) out.push(p);
	}
	return out;
}

// Key paths a set of templates reads from one data file, as arrays of keys:
// `sdks.version` gives ["version"]. A bare or bracketed use gives [], which
// stands for the whole file.
function dataReferences(files, name) {
	const paths = [];
	const re = new RegExp(`\\b${name}\\b((?:\\.[A-Za-z_]\\w*)*)`, "g");
	for (const f of files) {
		let body;
		try {
			body = readFileSync(f, "utf8");
		} catch {
			continue;
		}
		for (const m of nunjucksExpressions(body).matchAll(re)) {
			paths.push(m[1] ? m[1].slice(1).split(".") : []);
		}
	}
	return paths;
}

// voicemlSamples.js reads each example's call-flow documents from
// _includes/samples/<dir>/ with readFileSync, so no include tag points at
// them. A page that shows voicemlSamples["<dir>"] depends on every file in
// that directory.
const SAMPLE_REF_RE = /voicemlSamples\[\s*["']([^"']+)["']\s*\]/g;

function collectSampleDeps(files) {
	const out = [];
	for (const f of files) {
		let body;
		try {
			body = readFileSync(f, "utf8");
		} catch {
			continue;
		}
		const expressions = nunjucksExpressions(body);
		SAMPLE_REF_RE.lastIndex = 0;
		let m;
		while ((m = SAMPLE_REF_RE.exec(expressions))) {
			const dir = resolve(SAMPLES_DIR, m[1]);
			let entries;
			try {
				entries = readdirSync(dir);
			} catch {
				continue;
			}
			for (const name of entries) out.push(join(dir, name));
		}
	}
	return out;
}

function listPageFiles(dir, out = []) {
	const SKIP = new Set([
		resolve(SRC, "_includes"),
		resolve(SRC, "_data"),
		resolve(SRC, "assets"),
		resolve(SRC, ".well-known"),
	]);
	if (SKIP.has(dir)) return out;
	let entries;
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return out;
	}
	for (const entry of entries) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) listPageFiles(full, out);
		else if (TEMPLATE_EXT.test(entry.name)) out.push(full);
	}
	return out;
}

function buildGitFileTimeMap() {
	const map = new Map();
	const SENTINEL = "COMMIT:";
	let raw;
	try {
		raw = execSync(`git log --format=${SENTINEL}%cI --name-only --diff-filter=AMR`, {
			cwd: REPO_ROOT,
			encoding: "utf8",
			maxBuffer: 256 * 1024 * 1024,
		});
	} catch {
		return map;
	}
	let currentTime = null;
	for (const line of raw.split("\n")) {
		if (line.startsWith(SENTINEL)) {
			currentTime = line.slice(SENTINEL.length);
			continue;
		}
		if (!line || !currentTime) continue;
		if (!map.has(line)) map.set(line, currentTime);
	}
	return map;
}

function maxIso(times) {
	let best = null;
	for (const t of times) {
		if (!t) continue;
		if (!best || t > best) best = t;
	}
	return best;
}

export default function lastmod() {
	const fileTime = buildGitFileTimeMap();
	const pages = listPageFiles(SRC);
	const result = {};
	const dependencies = new Map();
	const includes = new Map();
	// Redoc pages are built separately. Only the site's vendored copy dates a reference update.
	for (const [path, time] of fileTime) {
		if (path.startsWith("vendor/api-specs/") && path.endsWith(".json")) {
			result["./" + path] = time.slice(0, 10);
			dependencies.set(path, ["./" + path]);
		}
	}
	for (const page of pages) {
		const includeSet = walkIncludes(page);
		const dataDeps = collectDataDeps(includeSet);
		const sampleDeps = collectSampleDeps(includeSet);
		const all = [...includeSet, ...dataDeps, ...sampleDeps];
		const times = all.map((f) => fileTime.get(relative(REPO_ROOT, f)));
		const best = maxIso(times);
		const inputPath = "./" + relative(REPO_ROOT, page);
		includes.set(inputPath, includeSet);
		for (const file of all) {
			const path = relative(REPO_ROOT, file);
			if (!dependencies.has(path)) dependencies.set(path, []);
			dependencies.get(path).push(inputPath);
		}
		if (best) result[inputPath] = best.slice(0, 10);
	}
	const cutoff = new Date();
	cutoff.setUTCDate(cutoff.getUTCDate() - 91);
	result.changes = fileTime.size
		? websiteHistory(
				REPO_ROOT,
				dependencies,
				cutoff.toISOString().slice(0, 10),
				(page, path) =>
					includes.has(page)
						? dataReferences(includes.get(page), path.replace(/^.*\/|\.json$/g, ""))
						: null
			)
		: [];
	const log = "./src/changelog/index.njk";
	result[log] = maxIso([
		result[log],
		...result.changes.map((change) => change.timestamp.slice(0, 10)),
	]);
	return result;
}
