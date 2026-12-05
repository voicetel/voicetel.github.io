// Writes a Markdown version beside every public HTML page in _site
// (<path>/index.md), completing the site's llmstxt.org v2.1 support:
// /llms.txt indexes these files and every page head links its own
// version via rel="alternate" type="text/markdown".
//
// Run after `eleventy` and `docs:api` (npm run docs:md) so Redoc-rendered
// API pages are covered too. Redoc pages and pages whose <main> carries
// little text — client-rendered shells like the studio — get a title +
// description stub instead of an empty or unusable conversion. Redirect
// stubs and the 404 page are skipped.

import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";

const SITE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../_site");
const MIN_CONVERTED_LENGTH = 120;

const turndown = new TurndownService({
	headingStyle: "atx",
	codeBlockStyle: "fenced",
	bulletListMarker: "-",
});
turndown.use(gfm);
// UI chrome and embedded widgets are not page content.
turndown.remove([
	"script",
	"style",
	"svg",
	"button",
	"input",
	"select",
	"textarea",
	"iframe",
	"noscript",
]);
// Unwrap containers turndown would otherwise keep as raw HTML.
turndown.addRule("unwrapForm", {
	filter: ["form", "details"],
	replacement: (content) => content,
});
turndown.addRule("summaryAsBold", {
	filter: "summary",
	replacement: (content) => `**${content.trim()}**`,
});

function htmlFiles(dir, out = []) {
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) htmlFiles(full, out);
		else if (entry.endsWith(".html")) out.push(full);
	}
	return out;
}

function extractMain(html) {
	const start = html.indexOf("<main");
	if (start === -1) return null;
	const bodyStart = html.indexOf(">", start) + 1;
	const end = html.indexOf("</main>", bodyStart);
	return end === -1 ? null : html.slice(bodyStart, end);
}

function headField(html, name) {
	const match = html.match(new RegExp(`<meta name="${name}" content="([^"]*)"`));
	return match
		? match[1]
				.replace(/&quot;/g, '"')
				.replace(/&amp;/g, "&")
				.replace(/&lt;/g, "<")
				.replace(/&gt;/g, ">")
		: "";
}

function titleOf(html) {
	const match = html.match(/<title>([^<]*)<\/title>/);
	return match ? match[1].replace(/ — VoiceTel$/, "").trim() : "";
}

let written = 0;
let skipped = 0;

for (const file of htmlFiles(SITE_DIR)) {
	const rel = file.slice(SITE_DIR.length + 1);
	const html = readFileSync(file, "utf8");
	// Meta-refresh redirect stubs and the 404 carry no indexable content.
	if (rel === "404.html" || html.includes('http-equiv="refresh"')) {
		skipped += 1;
		continue;
	}
	// A Redoc API page is a reference interface rather than an article: it
	// gets a title + description stub, not a conversion of its navigation and
	// panels. So does any page whose converted text is too thin to be useful.
	// Pages with neither content nor title are skipped.
	const main = html.includes('id="redoc"') ? null : extractMain(html);
	let md = main === null ? "" : turndown.turndown(main).trim();
	if (md.replace(/\s+/g, " ").length < MIN_CONVERTED_LENGTH) {
		const title = titleOf(html);
		if (!title) {
			skipped += 1;
			continue;
		}
		const description = headField(html, "description");
		md = `# ${title}${description ? `\n\n${description}` : ""}`;
	}

	const target =
		basename(file) === "index.html"
			? join(dirname(file), "index.md")
			: join(dirname(file), `${basename(file, ".html")}.md`);
	writeFileSync(target, `${md}\n`);
	written += 1;
}

console.log(`markdown versions: ${written} written, ${skipped} skipped`);
