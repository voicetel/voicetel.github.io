// Shared renderer/main-process logging boundary. UMD lets index.html use the
// exact same redactor as main.js without a cross-loader CommonJS dependency.
(function (factory) {
	const api = factory();
	/* v8 ignore start -- one environment branch is unreachable per runtime */
	if (typeof module === "object" && module.exports) module.exports = api;
	if (typeof window !== "undefined") window.ConsoleMessage = api;
	/* v8 ignore stop */
})(function () {
	"use strict";

	// The main process echoes the renderer's warnings and errors to its own
	// console (main.js, webContents "console-message"). Since Electron 35 the
	// event's details are properties of its first argument, with `level` a string
	// ("info", "warning", "error" or "debug"); the old positional
	// (event, level, message) form is deprecated and is removed in Electron 47.
	const PREFIXES = new Map([
		["warning", "WARN"],
		["error", "ERROR"],
	]);

	// Defence in depth at the persistence/echo boundary. Call sites still avoid
	// secrets deliberately; this covers common credential and PII forms carried
	// unexpectedly by an Error or a server response.
	function redactLogMessage(value) {
		return String(value ?? "")
			.replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [redacted]")
			.replace(/\bsips?:[^@\s;>]+@/gi, "sip:[redacted]@")
			.replace(
				/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
				"[redacted-email]",
			)
			.replace(
				/(["']?(?:password|passwd|pwd|authorization|access[_-]?token|poll[_-]?token|device[_-]?key)["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}&]+)/gi,
				"$1[redacted]",
			)
			.replace(/\+?\(?\d[\d\s().-]*\d/g, (match) =>
				match.replace(/\D/g, "").length >= 7 ? "[redacted-number]" : match,
			);
	}

	/**
	 * The line to log for a renderer console message, or null to skip it (only
	 * warnings and errors are echoed).
	 * @param {{level?: string, message?: string}} [details]
	 * @returns {string|null}
	 */
	function consoleMessageLine(details) {
		const prefix = details ? PREFIXES.get(details.level) : undefined;
		return prefix ? `[${prefix}] ${redactLogMessage(details.message)}` : null;
	}

	return { consoleMessageLine, redactLogMessage };
});
