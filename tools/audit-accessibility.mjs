// Audits every page in _site with axe and HTML_CodeSniffer at phone, tablet,
// and desktop widths, in a current Chromium, and fails on any violation and on
// horizontal overflow. `npm run a11y` (pa11y) runs an older engine at a single
// desktop width, so it cannot see responsive layout or newer rules; this is
// the check that can.
//
// Serves _site itself, so no web server is needed. Requests to third parties
// are blocked, apart from the static CDNs the site loads code and fonts from,
// so the result does not depend on a chat widget or a CAPTCHA loading. What
// those would render is not audited here; check it on the live page, a few
// pages at a time, since the host rate-limits a sustained run.
//
// Usage: node tools/audit-accessibility.mjs [--widths 375,768,1280]
//        [--only <regex>] [--concurrency 6]
// Needs Chromium once: npx playwright install chromium

import { chromium } from "playwright";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = resolve(ROOT, "_site");
const ORIGIN = "http://audit.local";
const AXE_SOURCE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
const HTMLCS_SOURCE = readFileSync(require.resolve("html_codesniffer/build/HTMLCS.js"), "utf8");
const RULES = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"];
const STATIC_CDNS = new Set([
	"cdn.redocly.com",
	"cdn.jsdelivr.net",
	"fonts.googleapis.com",
	"fonts.gstatic.com",
]);
const TYPES = {
	".css": "text/css; charset=utf-8",
	".html": "text/html; charset=utf-8",
	".ico": "image/x-icon",
	".jpeg": "image/jpeg",
	".jpg": "image/jpeg",
	".js": "text/javascript; charset=utf-8",
	".json": "application/json",
	".mjs": "text/javascript; charset=utf-8",
	".png": "image/png",
	".svg": "image/svg+xml",
	".txt": "text/plain; charset=utf-8",
	".webmanifest": "application/manifest+json",
	".woff2": "font/woff2",
	".xml": "application/xml",
};

const args = process.argv.slice(2);
const option = (name, fallback) => {
	const index = args.indexOf(name);
	return index === -1 ? fallback : args[index + 1];
};
const widths = option("--widths", "375,768,1280").split(",").map(Number);
const only = option("--only", "") ? new RegExp(option("--only", "")) : null;
const concurrency = Number(option("--concurrency", "6"));

function htmlFiles(dir, out = []) {
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) htmlFiles(full, out);
		else if (entry.endsWith(".html")) out.push(full);
	}
	return out;
}

// Redirect stubs navigate away before they can be audited; their targets are
// audited in their own right. `--only` is matched against the page URL, with
// index.html left off.
const pages = htmlFiles(SITE)
	.map((file) => ({
		path:
			"/" +
			file
				.slice(SITE.length + 1)
				.split("\\")
				.join("/"),
		file,
	}))
	.filter(
		({ path, file }) =>
			(!only || only.test(path.replace(/(^|\/)index\.html$/, (_, slash) => slash || "/"))) &&
			!readFileSync(file, "utf8").includes('http-equiv="refresh"')
	);

async function serve(context) {
	const bodies = new Map();
	await context.route("**/*", async (route) => {
		const url = new URL(route.request().url());
		if (url.origin !== ORIGIN) {
			return STATIC_CDNS.has(url.hostname) ? route.continue() : route.abort();
		}
		let file = resolve(SITE, "." + decodeURIComponent(url.pathname));
		if (existsSync(file) && statSync(file).isDirectory()) {
			file = join(file, "index.html");
		}
		if (!file.startsWith(SITE) || !existsSync(file) || !statSync(file).isFile()) {
			return route.fulfill({ status: 404, body: "Not found" });
		}
		if (!bodies.has(file)) bodies.set(file, readFileSync(file));
		return route.fulfill({
			status: 200,
			contentType: TYPES[extname(file)] || "application/octet-stream",
			body: bodies.get(file),
		});
	});
	return context;
}

async function audit(context, path, width) {
	const page = await context.newPage({ viewport: { width, height: 900 } });
	const findings = [];
	const record = (finding) => findings.push({ ...finding, path, width });
	try {
		await page.goto(ORIGIN + path, { waitUntil: "load", timeout: 45000 });
		await page.evaluate(() => document.fonts.ready);
		await page.waitForTimeout(150);
		await page.addScriptTag({ content: AXE_SOURCE });
		await page.addScriptTag({ content: HTMLCS_SOURCE });
		const result = await page.evaluate(async (rules) => {
			const tidy = (text) => text.replace(/\s+/g, " ").trim();
			const run = await window.axe.run(document, {
				runOnly: { type: "tag", values: rules },
			});
			const axe = run.violations.flatMap((violation) =>
				violation.nodes.map((node) => ({
					rule: violation.id,
					impact: violation.impact,
					target: node.target.join(" "),
					message: tidy(node.any.concat(node.all).map((check) => check.message)[0] || ""),
				}))
			);
			const sniffs = await new Promise((resolveSniffs) => {
				window.HTMLCS.process("WCAG2AA", document, () => {
					resolveSniffs(
						window.HTMLCS.getMessages()
							.filter((message) => message.type === 1)
							.map((message) => ({
								rule: "htmlcs:" + message.code,
								impact: "serious",
								target: message.element
									? message.element.tagName.toLowerCase() +
										(message.element.id ? "#" + message.element.id : "")
									: "",
								message: tidy(message.msg),
							}))
					);
				});
			});
			return {
				axe,
				sniffs,
				overflow:
					document.documentElement.scrollWidth > document.documentElement.clientWidth,
			};
		}, RULES);
		result.axe.forEach(record);
		result.sniffs.forEach(record);
		if (result.overflow) {
			record({
				rule: "horizontal-overflow",
				impact: "serious",
				target: "html",
				message: "The page scrolls sideways at this width",
			});
		}
	} catch (error) {
		record({
			rule: "page-load",
			impact: "serious",
			target: path,
			message: String(error).split("\n")[0],
		});
	}
	await page.close();
	return findings;
}

if (!pages.length) {
	console.log("No pages to audit. Run `npm run build` first.");
	process.exit(1);
}

const browser = await chromium.launch({ headless: true });
const contexts = await Promise.all(
	Array.from({ length: Math.min(concurrency, pages.length * widths.length) }, () =>
		browser.newContext().then(serve)
	)
);
const queue = pages.flatMap((page) => widths.map((width) => [page.path, width]));
const findings = [];
let next = 0;
await Promise.all(
	contexts.map(async (context) => {
		while (next < queue.length) {
			const [path, width] = queue[next++];
			findings.push(...(await audit(context, path, width)));
		}
	})
);
await browser.close();

findings.sort(
	(a, b) => a.path.localeCompare(b.path) || a.width - b.width || a.rule.localeCompare(b.rule)
);
for (const finding of findings) {
	console.log(
		`${finding.path.replace(/index\.html$/, "")} @${finding.width}  ${finding.rule} (${finding.impact})  ${finding.target.slice(0, 160)}`
	);
	console.log(`    ${finding.message.slice(0, 200)}`);
}
const tally = (prefix) => findings.filter((f) => f.rule.startsWith(prefix)).length;
console.log(
	`\nAudited ${pages.length} pages × ${widths.length} widths (${queue.length} runs): ` +
		`${tally("htmlcs:")} HTML_CodeSniffer errors, ` +
		`${findings.filter((f) => !f.rule.startsWith("htmlcs:")).length} axe violations, overflows, or load errors.`
);
process.exit(findings.length ? 1 : 0);
