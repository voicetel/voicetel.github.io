import syntaxHighlight from "@11ty/eleventy-plugin-syntaxhighlight";
import markdownIt from "markdown-it";
import markdownItAnchor from "markdown-it-anchor";
import markdownItAttrs from "markdown-it-attrs";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

export default function (eleventyConfig) {
	eleventyConfig.addPassthroughCopy({ "src/assets": "assets" });
	eleventyConfig.addPassthroughCopy({ "vendor/api-specs": "api-specs" });
	eleventyConfig.addPassthroughCopy("src/CNAME");
	eleventyConfig.addPassthroughCopy("src/robots.txt");
	eleventyConfig.addPassthroughCopy({ "src/.well-known": ".well-known" });

	eleventyConfig.addPlugin(syntaxHighlight, {
		preAttributes: { tabindex: 0 },
	});

	const md = markdownIt({
		html: true,
		linkify: true,
		typographer: true,
	})
		.use(markdownItAnchor, {
			permalink: markdownItAnchor.permalink.headerLink({
				safariReaderFix: true,
			}),
			level: [2, 3, 4],
		})
		.use(markdownItAttrs);
	eleventyConfig.setLibrary("md", md);

	eleventyConfig.addShortcode("icon", function (name, label) {
		const safe = String(name).replace(/[^a-z0-9-]/gi, "");
		const path = resolve(__dirname, `src/_includes/icons/${safe}.svg`);
		let svg;
		try {
			svg = readFileSync(path, "utf8");
		} catch {
			return `<!-- icon "${safe}" not vendored -->`;
		}
		const accessible = label
			? svg.replace("<svg", `<svg role="img" aria-label="${label}"`)
			: svg.replace("<svg", '<svg aria-hidden="true"');
		return accessible;
	});

	eleventyConfig.addFilter("isoDate", (value) => {
		const d = value instanceof Date ? value : new Date(value);
		return d.toISOString().slice(0, 10);
	});

	function rateCurve(pricing, serviceId) {
		const service = pricing.groups
			.flatMap((group) => group.services)
			.find((s) => s.id === serviceId);
		if (!service?._curve) {
			throw new Error(`rateCurve: no rate curve for service "${serviceId}"`);
		}
		return service._curve;
	}

	// Same sampled-curve interpolation as rateFromCurve() in
	// src/assets/js/pricing-calculator.js, so a volume-tier rate quoted
	// elsewhere on the site matches what the /pricing/ calculator shows.
	function volumeRateValue(pricing, serviceId, volume) {
		const curve = rateCurve(pricing, serviceId);
		if (volume <= curve[0][0]) return curve[0][1];
		for (let i = 0; i < curve.length - 1; i++) {
			const [v1, r1] = curve[i];
			const [v2, r2] = curve[i + 1];
			if (volume >= v1 && volume <= v2) {
				return r1 + ((r2 - r1) * (volume - v1)) / (v2 - v1);
			}
		}
		return curve[curve.length - 1][1];
	}

	eleventyConfig.addFilter("rateCurve", rateCurve);
	eleventyConfig.addFilter("volumeRateValue", volumeRateValue);
	eleventyConfig.addFilter(
		"volumeRate",
		(pricing, serviceId, volume) => `$${volumeRateValue(pricing, serviceId, volume).toFixed(4)}`
	);

	// Article layout: split a legacy page body into its hero block (eyebrow, h1,
	// lede, action row) and the rest, so the layout can render the hero as a band.
	eleventyConfig.addFilter("splitHero", (html) => {
		const src = String(html);
		// The hero is the run of top-level elements before the first top-level block
		// (section, aside, div, form, table, list …). Depth is tracked so a <section>
		// nested inside a wrapper div never splits that wrapper.
		const voids = new Set([
			"area",
			"base",
			"br",
			"col",
			"embed",
			"hr",
			"img",
			"input",
			"link",
			"meta",
			"param",
			"source",
			"track",
			"wbr",
		]);
		const blocks = new Set([
			"section",
			"aside",
			"article",
			"div",
			"form",
			"table",
			"ul",
			"ol",
			"dl",
			"nav",
			"figure",
			"pre",
			"details",
			"blockquote",
			"main",
			"header",
			"footer",
		]);
		const tagRe = /<(\/)?([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g;
		let depth = 0;
		let m;
		while ((m = tagRe.exec(src)) !== null) {
			const [, closing, rawName, attrs] = m;
			const name = rawName.toLowerCase();
			if (name === "script" || name === "style") {
				if (!closing) {
					// Skip to the matching close tag so markup inside it is ignored.
					const close = src.indexOf(`</${name}`, tagRe.lastIndex);
					if (close > -1) tagRe.lastIndex = close;
				}
				continue;
			}
			if (closing) {
				depth = Math.max(0, depth - 1);
				continue;
			}
			if (depth === 0 && blocks.has(name)) {
				return { hero: src.slice(0, m.index), body: src.slice(m.index) };
			}
			if (!voids.has(name) && !/\/\s*$/.test(attrs)) depth++;
		}
		return { hero: src, body: "" };
	});

	// Prism leaves ">" unescaped in highlighted text; html-validate's
	// no-raw-characters rule wants "&gt;". Escape text-node ">" only, leaving tags alone.
	eleventyConfig.addFilter("escapeGt", (html) =>
		String(html).replace(/(<[^>]*>)|>/g, (match, tag) => tag || "&gt;")
	);

	// List (undiscounted) rate for any service in pricing.json, formatted for
	// display: 2 decimals for monthly items, 4 for per-unit traffic rates.
	eleventyConfig.addFilter("listRate", (pricing, serviceId) => {
		for (const group of pricing.groups) {
			const service = group.services.find((s) => s.id === serviceId);
			if (service) {
				return `${service.baseRate.toFixed(service.baseRate >= 1 ? 2 : 4)}`;
			}
		}
		throw new Error(`listRate: unknown service "${serviceId}"`);
	});

	eleventyConfig.addFilter("where", (items, key, value) =>
		items.filter((item) => item[key] === value)
	);

	eleventyConfig.addFilter("maxCount", (items, key) =>
		Math.max(...items.map((item) => item[key].length))
	);

	// SVG <text> does not wrap, so illustration templates break longer
	// strings into lines of at most `width` characters at word boundaries.
	eleventyConfig.addFilter("wrapText", (text, width) => {
		const lines = [];
		for (const word of String(text).split(/\s+/)) {
			const last = lines.length - 1;
			if (last >= 0 && lines[last].length + 1 + word.length <= width) {
				lines[last] += ` ${word}`;
			} else {
				lines.push(word);
			}
		}
		return lines;
	});

	const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
	eleventyConfig.addFilter("usd", (value) => usd.format(value));
	eleventyConfig.addFilter("thousands", (value) => new Intl.NumberFormat("en-US").format(value));
	const andList = new Intl.ListFormat("en-US", { style: "long", type: "conjunction" });
	eleventyConfig.addFilter("andList", (items) => andList.format(items));

	eleventyConfig.addShortcode("year", () => String(new Date().getFullYear()));

	eleventyConfig.addShortcode("yearsSince", (startYear) =>
		String(new Date().getFullYear() - Number(startYear))
	);

	eleventyConfig.addShortcode("todayISO", () => new Date().toISOString().slice(0, 10));

	eleventyConfig.addShortcode("todayLong", () =>
		new Intl.DateTimeFormat("en-US", {
			year: "numeric",
			month: "long",
			day: "numeric",
		}).format(new Date())
	);

	// Path-prefixes that drive the schema.org @type selector in pageJsonLd.
	const CONTENT_PREFIXES = [
		"/docs/",
		"/support/",
		"/voiceml/migrate",
		"/voiceml/calculator",
		"/voiceml/compatibility",
		"/voiceml/validator",
		"/pricing/",
		"/network/",
		"/colocations/",
		"/cloud-regions/",
	];
	const TECH_ARTICLE_PREFIXES = [
		"/docs/api/",
		"/docs/sdks",
		"/docs/voiceml-sdks",
		"/support/voice/",
	];

	function startsWithAny(url, prefixes) {
		if (!url) return false;
		return prefixes.some((p) => url === p || url.startsWith(p));
	}

	// Convert a YYYY-MM-DD date string into a fully-qualified ISO 8601
	// datetime at midnight UTC. Google's Rich Results checker flags
	// date-only values on Article.datePublished / dateModified as
	// "Invalid datetime" + "missing a timezone".
	function toIsoDateTime(d) {
		if (!d) return d;
		return /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d}T00:00:00+00:00` : d;
	}

	eleventyConfig.addShortcode(
		"pageJsonLd",
		function (pageUrl, inputPath, title, description, lastmodMap, dpMap, site) {
			const mod = lastmodMap && lastmodMap[inputPath];
			if (!mod) return "";
			const pub = (dpMap && dpMap[inputPath]) || mod;
			let type = "WebPage";
			if (startsWithAny(pageUrl, TECH_ARTICLE_PREFIXES)) {
				type = "TechArticle";
			} else if (startsWithAny(pageUrl, CONTENT_PREFIXES)) {
				type = "Article";
			}
			const url = `${site.url}${pageUrl}`;
			const name = title ? `${title} — ${site.brand}` : `${site.brand} — ${site.tagline}`;
			const desc = description || site.description;
			const ogImage = `${site.url}/assets/img/og-default.png`;
			const payload = {
				"@context": "https://schema.org",
				"@type": type,
				url,
				name,
				description: desc,
				image: { "@type": "ImageObject", url: ogImage, width: 1200, height: 630 },
				datePublished: toIsoDateTime(pub),
				dateModified: toIsoDateTime(mod),
				inLanguage: site.lang || "en",
				isPartOf: { "@type": "WebSite", name: site.brand, url: site.url },
				publisher: {
					"@type": "Organization",
					name: site.brand,
					url: site.url,
					logo: { "@type": "ImageObject", url: ogImage, width: 1200, height: 630 },
				},
			};
			if (type !== "WebPage") {
				payload.headline = title || site.brand;
				payload.author = { "@type": "Organization", name: site.brand, url: site.url };
				payload.mainEntityOfPage = { "@type": "WebPage", "@id": url };
			}
			return `<script type="application/ld+json">${JSON.stringify(payload)}</script>`;
		}
	);

	// Builds a flat, newest-first list of pages updated within `days`.
	// Used by /changelog/ (grouped view) and /changelog/feed.xml (Atom).
	function changelogFlat(allPages, lastmodMap, days) {
		const cutoff = new Date();
		cutoff.setUTCDate(cutoff.getUTCDate() - days);
		const cutoffIso = cutoff.toISOString().slice(0, 10);
		const out = [];
		for (const p of allPages || []) {
			if (!p || !p.url) continue;
			if (p.data && p.data.eleventyExcludeFromCollections) continue;
			if (p.url === "/404.html" || p.url === "/changelog/") continue;
			const inputPath = p.inputPath;
			const date =
				(lastmodMap && lastmodMap[inputPath]) ||
				(p.date && p.date.toISOString && p.date.toISOString().slice(0, 10));
			if (!date || date < cutoffIso) continue;
			const rawTitle = p.data && p.data.title;
			const title = rawTitle || (p.url === "/" ? "Home" : p.url);
			out.push({
				url: p.url,
				title,
				description: (p.data && p.data.description) || "",
				date,
			});
		}
		out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
		return out;
	}

	eleventyConfig.addFilter("changelogFlat", function (allPages, lastmodMap, days) {
		return changelogFlat(allPages, lastmodMap, Number(days) || 90);
	});

	eleventyConfig.addFilter("changelogGroups", function (allPages, lastmodMap, days) {
		const flat = changelogFlat(allPages, lastmodMap, Number(days) || 90);
		const groups = [];
		let current = null;
		for (const e of flat) {
			if (!current || current.date !== e.date) {
				current = { date: e.date, entries: [] };
				groups.push(current);
			}
			current.entries.push(e);
		}
		return groups;
	});

	// Every indexable HTML page plus the Redoc API docs, which are not Eleventy
	// collection members. Redirect stubs and the 404 are excluded; so is
	// anything that opts out of collections. Shared by searchIndex and llmsTxt.
	function collectPageEntries(allPages, apiSpecs) {
		const entries = [];
		const seen = new Set();
		// Front matter is HTML-escaped for meta tags; decode the named entities
		// so JSON and plain-text consumers (search index, llms.txt) get readable
		// characters. &amp; goes last so "&amp;lt;" decodes to "&lt;", not "<".
		const decode = (value) =>
			value
				.replace(/&lt;/g, "<")
				.replace(/&gt;/g, ">")
				.replace(/&quot;/g, '"')
				.replace(/&#39;/g, "'")
				.replace(/&amp;/g, "&");
		const push = (title, url, description) => {
			if (!title || !url || seen.has(url)) return;
			seen.add(url);
			entries.push({
				title: decode(String(title).replace(/\s+/g, " ").trim()),
				url,
				description: decode(
					String(description || "")
						.replace(/\s+/g, " ")
						.trim()
				).slice(0, 200),
			});
		};
		for (const p of allPages || []) {
			const data = p?.data || {};
			if (!p?.url || data.eleventyExcludeFromCollections) continue;
			if (!p.outputPath || !p.outputPath.endsWith(".html")) continue;
			if (p.url === "/404.html") continue;
			push(data.title, p.url, data.description);
		}
		for (const spec of Object.values(apiSpecs || {})) {
			push(
				[spec.title, spec.version].filter(Boolean).join(" "),
				spec.urlPath,
				spec.description || `REST API reference (${spec.operationCount} operations)`
			);
		}
		entries.sort((a, b) => a.title.localeCompare(b.title));
		return entries;
	}

	// Index for the footer site search (assets/js/site-search.js), rendered to
	// /search-index.json.
	eleventyConfig.addFilter("searchIndex", function (allPages, apiSpecs) {
		return JSON.stringify(collectPageEntries(allPages, apiSpecs));
	});

	// URL of a page's generated markdown version (llmstxt.org v2.1): directory
	// URLs append index.md, .html URLs swap the extension. Written beside every
	// public page by tools/build-markdown-versions.mjs after the build.
	function markdownUrl(url) {
		if (!url) return url;
		if (url.endsWith("/")) return `${url}index.md`;
		if (url.endsWith(".html")) return `${url.slice(0, -".html".length)}.md`;
		return `${url}.md`;
	}
	eleventyConfig.addFilter("markdownUrl", markdownUrl);

	// Root /llms.txt per the llmstxt.org v2.1 standard: H1 site name, blockquote
	// summary, Base URL line, then H2 sections whose file lists link the
	// markdown version of every public page. Sections match in order — first
	// match wins — so narrower prefixes (/docs/api/) precede wider (/docs/).
	eleventyConfig.addFilter("llmsTxt", function (allPages, apiSpecs, site) {
		const startsWithAny = (url, prefixes) => prefixes.some((prefix) => url.startsWith(prefix));
		const sections = [
			{
				heading: "Products",
				summary:
					"Programmable voice, SIP trunking, messaging, numbers, lookups, hosted PBX, calling applications, and the SDN appliance.",
				match: (url) =>
					startsWithAny(url, [
						"/voice/",
						"/messaging/",
						"/numbers/",
						"/sip-trunking/",
						"/conversations/",
						"/ai-agents/",
						"/pbx/",
						"/caller-lookup/",
						"/carrier-lookup/",
						"/phone/",
						"/sdn/",
					]),
			},
			{
				heading: "VoiceML",
				summary:
					"VoiceML is VoiceTel's XML-based programmable voice markup, with a runtime compatible with Twilio's voice markup. Language reference, migration guide, compatibility matrix, dashboard, studio, validator, and calculator.",
				match: (url) => url.startsWith("/voiceml/"),
			},
			{
				heading: "API reference",
				summary:
					"Versioned REST API references rendered from OpenAPI specifications. The markdown versions are summaries; the raw specifications follow in the next section.",
				match: (url) => url.startsWith("/docs/api/"),
			},
			{
				heading: "OpenAPI specifications",
				summary: "The raw OpenAPI (JSON) sources for the API references above.",
				// Linked as-is rather than through .md versions: the JSON spec is
				// already the LLM-friendly artifact for these pages.
				items: Object.values(apiSpecs || {})
					.sort((a, b) => a.name.localeCompare(b.name))
					.map((spec) => ({
						title: [spec.title, spec.version].filter(Boolean).join(" "),
						link: `/api-specs/${spec.name}.json`,
						description: (spec.description || `${spec.operationCount} operations`)
							.replace(/\s+/g, " ")
							.trim()
							.slice(0, 200),
					})),
			},
			{
				heading: "Documentation",
				summary:
					"Developer guides and references for VoiceML, voice, messaging, E911, and SDKs.",
				match: (url) => url.startsWith("/docs/") || url.startsWith("/developers/"),
			},
			{
				heading: "Support: voice and SIP trunking",
				summary:
					"Setup and troubleshooting guides for SIP trunking, PBX and endpoint integration, codecs, NAT, and network configuration.",
				match: (url) => url.startsWith("/support/voice/"),
			},
			{
				heading: "Support: VoiceML",
				summary: "Guides for building and debugging VoiceML applications.",
				match: (url) => url.startsWith("/support/voiceml/"),
			},
			{
				heading: "Support: AI agent calling compliance",
				summary:
					"The AI agent calling compliance flow: law basics, consent, calling restrictions, outbound and inbound flows, state laws, liability, and a checklist. Informational, not legal advice.",
				match: (url) => url.startsWith("/support/ai-agents/"),
			},
			{
				heading: "Support: messaging",
				summary:
					"A2P 10DLC registration, opt-in and opt-out compliance, and messaging setup guides.",
				match: (url) => url.startsWith("/support/messaging/"),
			},
			{
				heading: "Support",
				summary: "Support hub and ticketing.",
				match: (url) => url.startsWith("/support/"),
			},
			{
				heading: "Enterprise, integrators, and infrastructure",
				summary:
					"Wholesale voice programs, migration services, integrator offerings, and network infrastructure.",
				match: (url) =>
					startsWithAny(url, ["/enterprise/", "/integrators/", "/infrastructure/"]),
			},
			{
				heading: "Pricing and company",
				summary:
					"Rates, FAQ, legal, company information, network status, changelog, and account pages.",
				match: () => true,
			},
		];
		const entries = collectPageEntries(allPages, apiSpecs);
		// First matching section wins; the catch-all takes the remainder.
		const buckets = sections.map((section) => (section.items ? [...section.items] : []));
		for (const entry of entries) {
			const index = sections.findIndex(
				(section) => !section.items && section.match(entry.url)
			);
			if (index !== -1) buckets[index].push(entry);
		}
		const out = [
			`# ${site.brand}`,
			"",
			`> ${site.tagline}. ${site.description}`,
			"",
			`Base URL: ${String(site.url).replace(/\/+$/, "")}/`,
			"",
			"Every page on this site has a markdown version generated beside its HTML, and the links below point at those .md files; the human HTML page sits at the same URL without the markdown suffix (index.md for directory URLs). Key entry points:",
			"",
			`- Home page: [${site.brand} home](${markdownUrl("/")})`,
			"- Machine-readable index of every page: [/search-index.json](/search-index.json)",
			"- Sitemap: [/sitemap.xml](/sitemap.xml)",
		];
		sections.forEach((section, index) => {
			const items = buckets[index];
			if (items.length === 0) return;
			out.push("", `## ${section.heading}`, "");
			if (section.summary) out.push(section.summary, "");
			for (const entry of items) {
				const link = entry.link || markdownUrl(entry.url);
				out.push(
					`- [${entry.title}](${link})${entry.description ? `: ${entry.description}` : ""}`
				);
			}
		});
		return `${out.join("\n")}\n`;
	});

	eleventyConfig.addShortcode("breadcrumbsJsonLd", function (pageUrl, allPages, siteUrl) {
		if (!pageUrl || pageUrl === "/") return "";
		const segments = pageUrl.split("/").filter(Boolean);
		if (segments.length === 0) return "";
		const items = [{ name: "Home", url: `${siteUrl}/` }];
		let cursor = "";
		for (const seg of segments) {
			cursor += `/${seg}`;
			const url = `${cursor}/`;
			const match = (allPages || []).find((p) => p && p.url === url);
			if (!match && url !== pageUrl) continue;
			const title =
				match?.data?.title ||
				seg.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
			items.push({ name: title, url: `${siteUrl}${url}` });
		}
		if (items.length < 3) return "";
		const itemListElement = items.map((it, i) => ({
			"@type": "ListItem",
			position: i + 1,
			name: it.name,
			item: it.url,
		}));
		const payload = {
			"@context": "https://schema.org",
			"@type": "BreadcrumbList",
			itemListElement,
		};
		return `<script type="application/ld+json">${JSON.stringify(payload)}</script>`;
	});

	// Wrap every standalone "Twilio" mention in an <abbr> carrying the
	// trademark disclosure as its title. The transform runs after
	// rendering and skips <pre>, <code>, <title>, <script>, <style>, and
	// <meta> blocks, plus any "Twilio" already inside an HTML tag or
	// attribute. Single source of truth, applied site-wide.
	const TM_TWILIO =
		'<abbr class="tm" title="Twilio is a trademark of Twilio Inc. VoiceTel is not affiliated with or endorsed by Twilio.">Twilio</abbr>';
	const TM_SKIP =
		/<(pre|code|title|script|style)\b[\s\S]*?<\/\1>|<meta\b[^>]*>|\bTwilio\b(?![^<>]*>)/g;
	eleventyConfig.addTransform("tmTwilio", function (content, outputPath) {
		if (!outputPath || !outputPath.endsWith(".html")) return content;
		return content.replace(TM_SKIP, (match) => (match[0] === "<" ? match : TM_TWILIO));
	});

	// A scroll container has to be keyboard-focusable: arrow keys scroll the
	// focused element, and a keyboard user has no other way to reach the lines
	// that overflow a code block or the columns that overflow a wide table.
	// The syntax-highlight plugin sets tabindex on the <pre> elements it
	// renders; this covers the hand-written ones and the table wrappers, so a
	// template never has to remember it. Markup built by a script (see
	// src/assets/js) sets tabindex itself.
	eleventyConfig.addTransform("scrollableRegions", function (content, outputPath) {
		if (!outputPath || !outputPath.endsWith(".html")) return content;
		return content.replace(/<(pre|div)\b([^>]*)>/g, (tag, name, attrs) => {
			const scrollable = name === "pre" || /\bclass="table-container"/.test(attrs);
			return scrollable && !/\stabindex=/.test(attrs)
				? `<${name}${attrs} tabindex="0">`
				: tag;
		});
	});

	return {
		dir: {
			input: "src",
			output: "_site",
			includes: "_includes",
			data: "_data",
		},
		templateFormats: ["njk", "md", "html", "11ty.js"],
		markdownTemplateEngine: "njk",
		htmlTemplateEngine: "njk",
	};
}
