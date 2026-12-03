// Footer site search: typeahead over the build-time index at
// /search-index.json. The index is fetched lazily on first interaction and
// all matching stays client-side — no query ever leaves the browser.
// Results are real links, so keyboard support is native focus movement:
// ArrowDown/ArrowUp move between the input and the results, Enter activates
// the focused link (or opens the first result from the input), Escape
// closes. Screen readers hear the result count through an aria-live status.

const root = document.querySelector("[data-site-search]");

if (root) {
	const input = root.querySelector("[data-search-input]");
	const list = root.querySelector("[data-search-results]");
	const status = root.querySelector("[data-search-status]");
	const MAX_RESULTS = 8;
	const MIN_QUERY = 2;

	let entries = null;
	let loading = null;
	let latest = "";
	// Set when Escape dismisses the dropdown, so the refocus that follows
	// does not immediately reopen it; cleared by typing or clicking.
	let dismissed = false;

	const loadIndex = () => {
		if (!loading) {
			loading = fetch("/search-index.json")
				.then((response) => (response.ok ? response.json() : []))
				.then((data) => {
					entries = Array.isArray(data) ? data : [];
				})
				.catch(() => {
					entries = [];
				});
		}
		return loading;
	};

	// Lower rank wins: title prefix > title substring > URL > description.
	const rank = (entry, q) => {
		const title = entry.title.toLowerCase();
		if (title.startsWith(q)) return 0;
		if (title.includes(q)) return 1;
		if (entry.url.toLowerCase().includes(q)) return 2;
		if ((entry.description || "").toLowerCase().includes(q)) return 3;
		return -1;
	};

	const resultLinks = () => Array.from(list.querySelectorAll("a"));

	const close = () => {
		list.hidden = true;
		list.textContent = "";
		status.textContent = "";
	};

	const render = (query) => {
		// Drop stale renders: only the most recent query may draw results.
		if (!entries || query !== latest) return;
		if (query.length < MIN_QUERY) {
			close();
			return;
		}
		const matches = entries
			.map((entry) => ({ entry, rank: rank(entry, query) }))
			.filter((match) => match.rank >= 0)
			.sort((a, b) => a.rank - b.rank || a.entry.title.localeCompare(b.entry.title))
			.slice(0, MAX_RESULTS)
			.map((match) => match.entry);

		list.textContent = "";
		if (!matches.length) {
			close();
			status.textContent = `No pages match “${query}”.`;
			return;
		}

		matches.forEach((entry) => {
			const item = document.createElement("li");
			item.className = "footer-search__result";

			const link = document.createElement("a");
			link.className = "footer-search__result-link";
			link.href = entry.url;

			const title = document.createElement("span");
			title.className = "footer-search__result-title";
			title.textContent = entry.title;

			const url = document.createElement("span");
			url.className = "footer-search__result-url";
			url.textContent = entry.url;

			link.append(title, url);
			item.append(link);
			list.append(item);
		});

		list.hidden = false;
		status.textContent = `${matches.length} result${matches.length === 1 ? "" : "s"} available. Use arrow keys to navigate, Enter to open.`;
	};

	const focusResult = (index) => {
		const links = resultLinks();
		if (!links.length) return;
		links[(index + links.length) % links.length].focus();
	};

	input.addEventListener("focus", () => {
		if (dismissed) return;
		loadIndex().then(() => render(latest));
	});

	input.addEventListener("click", () => {
		if (!dismissed) return;
		dismissed = false;
		loadIndex().then(() => render(latest));
	});

	input.addEventListener("input", () => {
		latest = input.value.trim().toLowerCase();
		dismissed = false;
		loadIndex().then(() => render(latest));
	});

	input.addEventListener("keydown", (event) => {
		if (event.key === "ArrowDown") {
			event.preventDefault();
			dismissed = false;
			if (list.hidden) render(latest);
			focusResult(0);
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			dismissed = false;
			focusResult(-1);
		} else if (event.key === "Escape") {
			dismissed = true;
			close();
		}
	});

	list.addEventListener("keydown", (event) => {
		const links = resultLinks();
		const index = links.indexOf(document.activeElement);
		if (event.key === "ArrowDown") {
			event.preventDefault();
			focusResult(index + 1);
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			if (index <= 0) input.focus();
			else focusResult(index - 1);
		} else if (event.key === "Escape") {
			dismissed = true;
			close();
			input.focus();
		}
	});

	// Without JS the feature is intentionally inert; with JS the form never
	// submits — Enter either follows the focused result link or opens the
	// first match from the input.
	root.addEventListener("submit", (event) => {
		event.preventDefault();
		const first = resultLinks()[0];
		if (first && document.activeElement === input) window.location.assign(first.href);
	});

	document.addEventListener("click", (event) => {
		if (!root.contains(event.target)) close();
	});

	// Tabbing out of the widget dismisses the dropdown.
	root.addEventListener("focusout", (event) => {
		if (!root.contains(event.relatedTarget)) close();
	});
}
