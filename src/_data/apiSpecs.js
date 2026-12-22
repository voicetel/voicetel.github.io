// Source of truth for /docs/api/ URLs and spec facts quoted in page copy.
// Reads vendor/api-specs/*.json at build time and exposes { name, version,
// majorMinor, urlPath, title, operationCount } per spec. Both the Redoc build
// script (tools/build-api-docs.mjs) and the Eleventy templates read the same
// shape, so a spec refresh updates every page without copy edits.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { resolve, dirname, basename } from "node:path";
import { fileURLToPath } from "node:url";

const SPECS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../vendor/api-specs");

function majorMinor(version) {
	const m = String(version || "")
		.replace(/^v/i, "")
		.match(/^(\d+)\.(\d+)/);
	return m ? `v${m[1]}.${m[2]}` : null;
}

const HTTP_METHODS = new Set(["get", "put", "post", "delete", "options", "head", "patch", "trace"]);

function countOperations(spec) {
	let count = 0;
	for (const item of Object.values(spec.paths || {})) {
		count += Object.keys(item).filter((key) => HTTP_METHODS.has(key)).length;
	}
	return count;
}

const files = readdirSync(SPECS_DIR)
	.filter((f) => f.endsWith(".json"))
	.sort();

const specs = {};
for (const file of files) {
	const name = basename(file, ".json");
	const specPath = resolve(SPECS_DIR, file);
	const spec = JSON.parse(readFileSync(specPath, "utf8"));
	// Upstream sometimes ships the version with the v prefix, sometimes without
	// (v2.2.8 → 2.2.10 swap). Normalize so rendered version strings stay
	// consistent across specs and across releases.
	const rawVersion = spec.info?.version || "";
	const version = /^v/i.test(rawVersion) ? rawVersion : rawVersion ? `v${rawVersion}` : "";
	const mm = majorMinor(version);
	if (!mm) {
		throw new Error(`apiSpecs: cannot derive majorMinor from version "${version}" for ${file}`);
	}
	// A spec whose filename matches its major.minor (e.g. v2.2.json at v2.2.0) is
	// the consolidated reference for that release and renders at /docs/api/{mm}/
	// directly. Per-resource specs keep the /docs/api/{mm}/{name}/ shape.
	const isConsolidated = name === mm;
	const lastmod = statSync(specPath).mtime.toISOString().slice(0, 10);
	const description = (spec.info?.description || "").replace(/\s+/g, " ").trim().slice(0, 280);
	specs[name] = {
		name,
		inputPath: `./vendor/api-specs/${file}`,
		version,
		majorMinor: mm,
		urlPath: isConsolidated ? `/docs/api/${mm}/` : `/docs/api/${mm}/${name}/`,
		title: spec.info?.title || name,
		description,
		consolidated: isConsolidated,
		operationCount: countOperations(spec),
		lastmod,
	};
}

export default specs;
