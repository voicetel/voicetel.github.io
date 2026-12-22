import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

// The first commit containing the editorial history is already covered by it.
// Follow merges on the publishing branch once, without exposing commit messages.
export function websiteHistory(root, dependencies, cutoff) {
	const git = (...args) =>
		execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
	const baseline = git(
		"log",
		"--first-parent",
		"--diff-filter=A",
		"-1",
		"--format=%H",
		"--",
		"src/_data/changelog.js"
	).trim();
	if (!baseline) return [];
	const commits = git(
		"log",
		"--first-parent",
		"--since-as-filter=" + cutoff + "T00:00:00Z",
		"--format=%H %cI",
		`${baseline}..HEAD`
	).trim();
	const changes = [];
	for (const line of commits.split("\n").filter(Boolean)) {
		const [hash, timestamp] = line.split(" ");
		const diff = git(
			"diff",
			"--no-ext-diff",
			"--no-renames",
			"--unified=0",
			"--ignore-space-change",
			hash + "^",
			hash,
			"--",
			"src",
			"vendor/api-specs",
			":(exclude)src/assets"
		);
		const affected = new Map();
		for (const file of diff.split(/^diff --git /m).slice(1)) {
			const path = file.match(/^a\/(.+?) b\//)?.[1];
			if (!path || path.startsWith("src/changelog/") || path === "src/_data/changelog.js")
				continue;
			const lines = file
				.split("\n")
				.filter((s) => /^[+-]/.test(s) && !/^(---|\+\+\+)/.test(s));
			if (!lines.some((s) => s.slice(1).trim())) continue;
			const links = lines.some((s) =>
				/href\s*=|https?:\/\/|"(?:url|href|guide|repo|cdn)"\s*:/i.test(s)
			);
			const shared =
				path === "src/_data/site.json" ||
				/^src\/_includes\/(?:layouts\/|partials\/(?:nav|footer)\.)/.test(path);
			if (shared && links) affected.set("/", "navigation");
			for (const page of dependencies.get(path) || []) {
				const kind = path.startsWith("vendor/api-specs/")
					? "reference"
					: page === "./" + path && file.includes("\nnew file mode ")
						? "added"
						: links
							? "links"
							: "content";
				if (!affected.has(page) || kind === "added" || affected.get(page) === "content") {
					affected.set(page, kind);
				}
			}
		}
		for (const [page, kind] of affected) {
			changes.push({ page, kind, timestamp, hash });
		}
	}
	return changes;
}

export function recentChanges(groups, pages, specs, history, today) {
	const now = new Date(today);
	now.setUTCDate(now.getUTCDate() - 89);
	const cutoff = now.toISOString().slice(0, 10);
	const targets = new Map();
	for (const page of pages) {
		if (
			!page.url ||
			!page.outputPath?.endsWith(".html") ||
			page.data?.eleventyExcludeFromCollections
		)
			continue;
		if (page.url === "/404.html" || page.url === "/changelog/") continue;
		targets.set(page.inputPath, {
			url: page.url,
			title: page.data.title || (page.url === "/" ? "VoiceTel homepage" : page.url),
		});
	}
	for (const spec of Object.values(specs)) {
		targets.set(spec.inputPath, { url: spec.urlPath, title: spec.title });
	}
	targets.set("/", { url: "/", title: "Website navigation" });
	const urls = new Set(["/changelog/", ...Array.from(targets.values(), (t) => t.url)]);
	const days = new Map();
	for (const { date, entries } of groups) {
		if (date < cutoff) continue;
		if (date > today || days.has(date) || new Date(date).toISOString().slice(0, 10) !== date) {
			throw new Error(`Invalid changelog date: ${date}`);
		}
		days.set(date, [...entries]);
	}
	const descriptions = {
		navigation: "Updated links shared across VoiceTel.com.",
		links: "Revised links on this page.",
		reference: "Updated the published API specification and reference.",
		content: "Revised the page content.",
		added: "Published a new page on VoiceTel.com.",
	};
	for (const { page, kind, timestamp, hash } of history) {
		const target = targets.get(page);
		const date = timestamp.slice(0, 10);
		if (!target || date < cutoff || date > today) continue;
		const id = createHash("sha256")
			.update(hash + page)
			.digest("hex")
			.slice(0, 16);
		if (!days.has(date)) days.set(date, []);
		days.get(date).push({ ...target, id, timestamp, description: descriptions[kind] });
	}
	return [...days.keys()]
		.sort()
		.reverse()
		.map((date) => {
			const entries = days
				.get(date)
				.map((entry) => ({
					timestamp: date + "T00:00:00Z",
					...entry,
				}))
				.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
			const ids = new Set();
			for (const { id, url } of entries) {
				if (ids.has(id) || !/^[a-z0-9-]+$/.test(id) || !urls.has(url)) {
					throw new Error(`Invalid changelog entry: ${date}-${id} (${url})`);
				}
				ids.add(id);
			}
			return { date, entries };
		});
}
