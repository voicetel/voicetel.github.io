import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

// Key paths whose values differ between two parsed JSON documents. Array
// positions are left out, so a path names the property and not the element.
function changedPaths(before, after, path = [], out = []) {
	if (JSON.stringify(before) === JSON.stringify(after)) return out;
	const plain = (v) => v && typeof v === "object" && !Array.isArray(v);
	if (plain(before) && plain(after)) {
		for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
			changedPaths(before[key], after[key], [...path, key], out);
		}
	} else if (Array.isArray(before) && Array.isArray(after)) {
		const length = Math.max(before.length, after.length);
		for (let i = 0; i < length; i++) changedPaths(before[i], after[i], path, out);
	} else {
		out.push(path);
	}
	return out;
}

// A page reads a changed value when one of its references to the data file
// names that value, one of its parents or one of its children.
function readsChange(references, changes) {
	return references.some((reference) =>
		changes.some((change) => {
			const shared = Math.min(reference.length, change.length);
			return reference.slice(0, shared).every((key, i) => key === change[i]);
		})
	);
}

// The first commit containing the editorial history is already covered by it.
// Follow merges on the publishing branch once, without exposing commit messages.
// `references(page, path)` lists the key paths a page reads from a JSON data
// file; without it every page that names the file counts as changed.
export function websiteHistory(root, dependencies, cutoff, references) {
	const git = (...args) =>
		execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
	const dataChanges = (hash, path) => {
		if (!references || !/^src\/_data\/[^/]+\.json$/.test(path)) return null;
		try {
			const read = (revision) =>
				JSON.parse(
					execFileSync("git", ["show", `${revision}:${path}`], {
						cwd: root,
						encoding: "utf8",
						maxBuffer: 128 * 1024 * 1024,
						stdio: ["ignore", "pipe", "ignore"],
					})
				);
			return changedPaths(read(hash + "^"), read(hash));
		} catch {
			return null;
		}
	};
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
			const isLink = (s) => /href\s*=|https?:\/\/|"(?:url|href|guide|repo|cdn)"\s*:/i.test(s);
			const changed = lines.filter((s) => s.slice(1).trim());
			const links = changed.some(isLink);
			const linksOnly = changed.every(isLink);
			const changes = dataChanges(hash, path);
			const shared =
				path === "src/_data/site.json" ||
				/^src\/_includes\/(?:layouts\/|partials\/(?:nav|footer)\.)/.test(path);
			if (shared && links) affected.set("/", "navigation");
			for (const page of dependencies.get(path) || []) {
				const read = changes && references(page, path);
				if (read && !readsChange(read, changes)) continue;
				const kind = path.startsWith("vendor/api-specs/")
					? "reference"
					: page === "./" + path && file.includes("\nnew file mode ")
						? "added"
						: linksOnly
							? "links"
							: "content";
				const current = affected.get(page);
				if (!current || kind === "added" || (current === "links" && kind === "content")) {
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
	const written = new Map();
	for (const { date, entries } of groups) {
		if (date < cutoff) continue;
		if (date > today || days.has(date) || new Date(date).toISOString().slice(0, 10) !== date) {
			throw new Error(`Invalid changelog date: ${date}`);
		}
		days.set(date, [...entries]);
		written.set(date, new Set(entries.map((entry) => entry.url)));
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
		const utcDate = new Date(timestamp).toISOString().slice(0, 10);
		if (!target || date < cutoff || date > today) continue;
		// A written entry for the page on either calendar date describes the change already.
		if (written.get(date)?.has(target.url) || written.get(utcDate)?.has(target.url)) continue;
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
				.sort(
					(a, b) =>
						Date.parse(b.timestamp ?? date + "T00:00:00Z") -
						Date.parse(a.timestamp ?? date + "T00:00:00Z")
				)
				.map((entry) => ({
					...entry,
					timestamp: date + "T00:00:00Z",
				}));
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
