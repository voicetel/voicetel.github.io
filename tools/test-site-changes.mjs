import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { recentChanges, websiteHistory } from "./site-changes.mjs";

test("website history tracks link edits, shared data and API pages without rebuild noise", (t) => {
	const root = mkdtempSync(join(tmpdir(), "site-history-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const git = (...args) => execFileSync("git", args, { cwd: root });
	git("init", "-q");
	const commit = (file, text) => {
		writeFileSync(join(root, file), text);
		git("add", file);
		git(
			"-c",
			"user.name=Test",
			"-c",
			"user.email=test@example.invalid",
			"commit",
			"-qm",
			"Private subject"
		);
	};
	mkdirSync(join(root, "src/_data"), { recursive: true });
	mkdirSync(join(root, "vendor/api-specs"), { recursive: true });
	commit("src/page.njk", '<a href="/old/">Guide</a>');
	commit("src/_data/changelog.js", "export default [];");
	const page = "./src/page.njk";
	const spec = "./vendor/api-specs/example.json";
	const deps = new Map([
		["src/page.njk", [page]],
		["src/_data/library.json", [page]],
		["vendor/api-specs/example.json", [spec]],
	]);
	const today = new Date().toISOString().slice(0, 10);
	const read = () => websiteHistory(root, deps, "2000-01-01");
	commit("README.md", "Internal documentation");
	assert.deepEqual(read(), []);
	commit("src/page.njk", '<a href="/new/">Guide</a>');
	assert.equal(read()[0].kind, "links");
	commit("src/_data/library.json", '{"version":"2"}');
	commit("src/_data/site.json", '{"href":"/help/"}');
	commit("vendor/api-specs/example.json", "{}");
	const pages = [
		{
			inputPath: page,
			url: "/guide/",
			outputPath: "_site/guide/index.html",
			data: { title: "Guide" },
		},
	];
	const specs = { example: { inputPath: spec, urlPath: "/reference/", title: "Reference" } };
	const render = () => recentChanges([], pages, specs, read(), today);
	const groups = render();
	assert.deepEqual(render(), groups);
	const entries = groups.flatMap((g) => g.entries);
	assert.deepEqual(entries.map((e) => e.url).sort(), ["/", "/guide/", "/guide/", "/reference/"]);
	assert.equal(new Set(entries.map((e) => e.id)).size, 4);
	assert.ok(!JSON.stringify(groups).includes("Private subject"));
	assert.deepEqual(recentChanges([], pages, specs, read(), "2099-01-01"), []);
	// A written entry for a page replaces that day's automatic entries for it.
	const written = [{ date: today, entries: [{ id: "note", url: "/guide/", title: "Note" }] }];
	assert.deepEqual(
		recentChanges(written, pages, specs, read(), today)
			.flatMap((g) => g.entries)
			.filter((e) => e.url === "/guide/")
			.map((e) => e.id),
		["note"]
	);
	// Prose changed beside a link is a content change, and a data change reaches
	// only the pages that read the changed value.
	commit("src/page.njk", '<p>New prose.</p>\n<a href="/newer/">Guide</a>');
	assert.equal(read()[0].kind, "content");
	commit("src/_data/library.json", '{"version":"3","guide":"/guide/"}');
	const reads = (keys) => websiteHistory(root, deps, "2000-01-01", () => [keys]);
	commit("src/_data/library.json", '{"version":"4","guide":"/guide/"}');
	const latest = (keys) => reads(keys).filter((c) => c.hash === reads([])[0].hash);
	assert.equal(latest(["guide"]).length, 0);
	assert.equal(latest(["version"]).length, 1);
	assert.equal(latest([]).length, 1);
	assert.throws(() =>
		recentChanges(
			[{ date: today, entries: [{ id: "bad", url: "https://example.org/" }] }],
			pages,
			specs,
			[],
			today
		)
	);
});

test("recentChanges recognizes written entries across timestamp date boundaries", () => {
	const pages = [
		{
			inputPath: "./src/page.njk",
			url: "/guide/",
			outputPath: "_site/guide/index.html",
			data: { title: "Guide" },
		},
	];
	const history = [
		{
			page: "./src/page.njk",
			kind: "content",
			timestamp: "2026-12-22T22:26:51-05:00",
			hash: "offset-timestamp",
		},
	];
	const automatic = recentChanges([], pages, {}, history, "2026-12-23");
	assert.equal(automatic[0].date, "2026-12-22");
	assert.equal(automatic[0].entries[0].timestamp, "2026-12-22T00:00:00Z");
	const groups = recentChanges(
		[{ date: "2026-12-23", entries: [{ id: "note", url: "/guide/", title: "Note" }] }],
		pages,
		{},
		history,
		"2026-12-23"
	);
	assert.deepEqual(
		groups
			.flatMap((group) => group.entries)
			.filter((entry) => entry.url === "/guide/")
			.map((entry) => entry.id),
		["note"]
	);
});
