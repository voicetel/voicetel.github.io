// Shared HTTP error classification for the VoiceTel apps.
//
// An error body's reason is a contract statement about this client, and
// only a 4xx carries one. A 5xx body — a gateway hiccup, a proxy's error
// page quoting a reason — classifies as a server failure so callers back
// off: the front line bans client IPs by HTTP error rate, and a client
// that escalates a 5xx as a device-level rejection (invalid_device,
// device_revoked) keeps hammering the erroring endpoint and can even
// revoke itself.
//
// THIS FILE IS VENDORED BYTE-IDENTICALLY IN voicetel-phone-mobile
// (www/js/http-reason.js) AND voicetel-phone-desktop
// (lib/http-reason.js). scripts/check-http-reason-parity.mjs fails the
// quality gate when the copies drift. voicetel-messages mirrors this
// rule in TypeScript (src/net/gateway-client.ts, gatewayErrorFrom).
(function (factory) {
	"use strict";
	/* v8 ignore start -- one environment branch is unreachable per runtime */
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	if (typeof window !== "undefined") window.PhoneHttpReason = api;
	/* v8 ignore stop */
})(function () {
	"use strict";

	function httpReason(status, bodyReason) {
		if (status < 500 && typeof bodyReason === "string" && bodyReason) {
			return bodyReason;
		}
		if (status === 429) return "rate_limited";
		return "server";
	}

	return { httpReason: httpReason };
});
