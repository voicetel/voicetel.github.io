// VoiceTel Messages magic-link enrollment for the desktop phone. UMD so the
// renderer can load this file directly and Node/Vitest can exercise the same
// HTTP, validation, persistence, polling and UI logic.
//
// Approval is persisted by the main-process secure device service before any
// SIP field is populated. The renderer never receives deviceKey, a private key
// or an access token. A first-ever approval does not register in the current
// session (review + Register); the renderer's onApproved saves the account
// with Save credentials and Register automatically switched on.
(function (factory) {
	/* v8 ignore start -- one environment branch is unreachable per runtime */
	// The shared HTTP error classification (lib/http-reason.js): required in
	// Node, and loaded by index.html as a plain script before this one.
	const httpReasonModule =
		typeof module === "object" && module.exports
			? require("./http-reason")
			: window.PhoneHttpReason;
	const api = factory(httpReasonModule);
	if (typeof module === "object" && module.exports) module.exports = api;
	if (typeof window !== "undefined") window.Provisioning = api;
	/* v8 ignore stop */
})(function (HttpReason) {
	"use strict";

	const DEFAULT_GATEWAY_BASE_URL = "https://api.voicetel.com";
	// Kept as a migration key only: new installs keep installId in safeStorage.
	const INSTALL_ID_KEY = "voicetel_provisioning_install_id";
	const PENDING_KEY = "voicetel_provisioning_pending";
	const DEFAULT_POLL_INTERVAL_MS = 3000;
	const MIN_POLL_INTERVAL_MS = 1000;
	const MAX_POLL_INTERVAL_MS = 60000;
	// Failed polls back off from the poll interval, doubling per consecutive
	// failure, up to this cap (and never sooner than a Retry-After).
	const MAX_POLL_BACKOFF_MS = 60000;
	const SIP_FIELDS = ["username", "password", "displayName", "callerID"];
	const UUID_RE =
		/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
	const NUMBER_RE = /^[2-9][0-9]{2}[2-9][0-9]{2}[0-9]{4}$/;
	// Messages parity: only these polling statuses end an enrollment locally;
	// every other HTTP failure (including 429 and 5xx) keeps retrying.
	const TERMINAL_POLL_STATUSES = new Set([401, 403, 404, 410]);
	// ...unless the server names a device state: those describe the device,
	// not this enrollment, so the poll carries on (mobile isTerminalHttpError).
	// The poll endpoint's contract (server-contract.md section 4.2) defines
	// none of them: they are token-endpoint reasons. A re-verification is
	// exactly the case where the device is reverify_required or suspended, so
	// ending the enrollment on them could strand a valid approval; they keep
	// polling, under the same backoff as any other failure, until the
	// enrollment is approved, denied or expires.
	const NON_TERMINAL_POLL_REASONS = new Set([
		"invalid_device",
		"device_suspended",
		"reverify_required",
	]);

	class ProvisioningError extends Error {
		constructor(message, kind = "error", status = 0) {
			super(message);
			this.name = "ProvisioningError";
			this.kind = kind;
			this.status = status;
		}
	}

	class StaleOperation extends Error {}

	function isObject(value) {
		return !!value && typeof value === "object" && !Array.isArray(value);
	}

	function own(object, key) {
		return Object.prototype.hasOwnProperty.call(object, key);
	}

	function normalizeGatewayBaseUrl(value) {
		const normalized = String(value || "")
			.trim()
			.replace(/\/+$/, "");
		return normalized || DEFAULT_GATEWAY_BASE_URL;
	}

	function validateGatewayBaseUrl(gateway) {
		let url;
		try {
			url = new URL(gateway);
		} catch {
			throw new ProvisioningError("The enrollment server URL is invalid.");
		}
		if (
			url.protocol !== "https:" ||
			url.username ||
			url.password ||
			(url.pathname !== "/" && url.pathname !== "") ||
			url.search ||
			url.hash
		) {
			throw new ProvisioningError(
				"The enrollment server must use an approved HTTPS origin.",
			);
		}
		return url.origin;
	}

	// Messages normalisation: formatting is ignored and a single leading NANP
	// country code is removed. The server applies the same ten-digit NANP rule.
	function normalizePhoneNumber(raw) {
		const digits = String(raw ?? "").replace(/\D/g, "");
		return digits.length === 11 && digits.startsWith("1")
			? digits.slice(1)
			: digits;
	}

	function isValidEnrollmentNumber(raw) {
		return NUMBER_RE.test(normalizePhoneNumber(raw));
	}

	function normalizeCallerId(input) {
		const raw = String(input || "").trim();
		const hasPlus = raw.startsWith("+");
		const digits = raw.replace(/\D/g, "");
		if (!digits) return "";
		if (hasPlus) return `+${digits}`;
		return digits.length === 10 ? `+1${digits}` : `+${digits}`;
	}

	function isValidE164(input) {
		return /^\+[1-9]\d{7,14}$/.test(normalizeCallerId(input));
	}

	// Keep this default byte-for-byte aligned with
	// RendererHelpers.sanitizeCallingName. The renderer injects that existing
	// helper explicitly, while tests/CommonJS callers can use this default.
	function sanitizeCallingName(raw) {
		if (!raw || typeof raw !== "string") return "";
		// eslint-disable-next-line no-control-regex
		const stripped = raw.replace(/[\u0000-\u001f\u007f"\\]/g, "");
		return stripped.replace(/\s+/g, " ").trim().slice(0, 64);
	}

	// Validate device + owning-account SIP atomically. No partial approval can
	// reach secure storage or the form. The DID must be the enrolled NANP number.
	function normalizeApprovedResponse(
		payload,
		sanitizeDisplayName = sanitizeCallingName,
		expectedNumber,
	) {
		if (!isObject(payload) || payload.state !== "approved") {
			throw new ProvisioningError(
				"The server returned an invalid approval response.",
				"invalid_approval",
			);
		}
		if (
			!isObject(payload.device) ||
			typeof payload.device.deviceId !== "string" ||
			!payload.device.deviceId ||
			payload.device.deviceId.length > 256 ||
			typeof payload.device.deviceKey !== "string" ||
			!payload.device.deviceKey ||
			payload.device.deviceKey.length > 4096 ||
			!isObject(payload.sip)
		) {
			throw new ProvisioningError(
				"Approval did not include a complete device and SIP settings.",
				"invalid_approval",
			);
		}
		const number = normalizePhoneNumber(payload.device.number);
		if (
			!isValidEnrollmentNumber(number) ||
			(expectedNumber !== undefined &&
				number !== normalizePhoneNumber(expectedNumber))
		) {
			throw new ProvisioningError(
				"Approval returned a different or invalid phone number.",
				"invalid_approval",
			);
		}
		for (const key of ["username", "password", "displayName"]) {
			if (typeof payload.sip[key] !== "string") {
				throw new ProvisioningError(
					`Approval has an invalid ${key}. No fields were changed.`,
					"invalid_approval",
				);
			}
		}
		if (
			!/^\d{10}$/.test(payload.sip.username) ||
			payload.sip.username !== number
		) {
			throw new ProvisioningError(
				"Approval has an invalid username. No fields were changed.",
				"invalid_approval",
			);
		}
		// Any non-empty password up to 128 characters (the SIP server is the
		// authority; the main process applies the same bound).
		if (!payload.sip.password || payload.sip.password.length > 128) {
			throw new ProvisioningError(
				"Approval has an invalid password. No fields were changed.",
				"invalid_approval",
			);
		}
		const callerID = own(payload.sip, "callerID") ? payload.sip.callerID : "";
		if (typeof callerID !== "string") {
			throw new ProvisioningError(
				"Approval has an invalid caller ID. No fields were changed.",
				"invalid_approval",
			);
		}
		const trimmedCallerID = callerID.trim();
		if (trimmedCallerID && !isValidE164(trimmedCallerID)) {
			throw new ProvisioningError(
				"Approval has an invalid caller ID. No fields were changed.",
				"invalid_approval",
			);
		}
		return {
			device: {
				deviceId: payload.device.deviceId,
				deviceKey: payload.device.deviceKey,
				number,
			},
			sip: {
				username: payload.sip.username,
				password: payload.sip.password,
				displayName: sanitizeDisplayName(payload.sip.displayName),
				callerID: trimmedCallerID,
			},
		};
	}

	function safePollInterval(seconds) {
		if (!Number.isFinite(seconds) || seconds <= 0) {
			return DEFAULT_POLL_INTERVAL_MS;
		}
		return Math.min(
			MAX_POLL_INTERVAL_MS,
			Math.max(MIN_POLL_INTERVAL_MS, Math.round(seconds * 1000)),
		);
	}

	// Messages parity: a pending response may omit a usable expiresIn. null
	// means "keep the last known expiry"; the expiry timer still bounds it.
	function positiveExpirySeconds(value) {
		return Number.isFinite(value) && value > 0 ? value : null;
	}

	function validateStartResponse(payload, now = Date.now()) {
		if (
			!isObject(payload) ||
			typeof payload.enrollmentId !== "string" ||
			!payload.enrollmentId ||
			typeof payload.pollToken !== "string" ||
			!payload.pollToken ||
			!isObject(payload.challenge) ||
			!Array.isArray(payload.challenge.methods) ||
			payload.challenge.methods.some((method) => typeof method !== "string") ||
			!Number.isFinite(payload.expiresIn) ||
			payload.expiresIn <= 0
		) {
			throw new ProvisioningError(
				"The server returned an invalid enrollment response.",
				"malformed",
			);
		}
		return {
			enrollmentId: payload.enrollmentId,
			pollToken: payload.pollToken,
			number: "",
			panelMode: payload.challenge.methods.includes("email_link")
				? "email"
				: "generic",
			interval: safePollInterval(payload.interval),
			expiresAt: now + payload.expiresIn * 1000,
		};
	}

	function normalizePublicKey(value) {
		if (
			!isObject(value) ||
			value.kty !== "EC" ||
			value.crv !== "P-256" ||
			typeof value.x !== "string" ||
			!/^[A-Za-z0-9_-]{43}$/.test(value.x) ||
			typeof value.y !== "string" ||
			!/^[A-Za-z0-9_-]{43}$/.test(value.y)
		) {
			return null;
		}
		return { kty: "EC", crv: "P-256", x: value.x, y: value.y };
	}

	function samePublicKey(left, right) {
		const a = normalizePublicKey(left);
		const b = normalizePublicKey(right);
		return !!a && !!b && a.x === b.x && a.y === b.y;
	}

	function parsePendingRecord(raw) {
		let value = raw;
		if (typeof raw === "string") {
			try {
				value = JSON.parse(raw);
			} catch {
				return null;
			}
		}
		if (
			!isObject(value) ||
			typeof value.enrollmentId !== "string" ||
			!value.enrollmentId ||
			typeof value.pollToken !== "string" ||
			!value.pollToken ||
			!isValidEnrollmentNumber(value.number) ||
			!["email", "generic"].includes(value.panelMode) ||
			!Number.isFinite(value.expiresAt) ||
			!UUID_RE.test(value.installId) ||
			!normalizePublicKey(value.publicKey)
		) {
			return null;
		}
		return {
			enrollmentId: value.enrollmentId,
			pollToken: value.pollToken,
			number: value.number,
			panelMode: value.panelMode,
			interval: safePollInterval(value.interval / 1000),
			expiresAt: value.expiresAt,
			installId: value.installId,
			publicKey: normalizePublicKey(value.publicKey),
		};
	}

	function validatePendingPoll(payload) {
		if (!isObject(payload) || typeof payload.state !== "string") {
			throw new ProvisioningError(
				"The server returned an invalid polling response.",
				"malformed",
			);
		}
		if (payload.state === "pending") {
			return {
				state: "pending",
				interval: safePollInterval(payload.interval),
				expiresIn: positiveExpirySeconds(payload.expiresIn),
			};
		}
		if (["approved", "denied", "expired"].includes(payload.state)) {
			return { state: payload.state };
		}
		throw new ProvisioningError(
			"The server returned an unknown enrollment state.",
			"malformed",
		);
	}

	async function responseText(response) {
		try {
			return await response.text();
		} catch {
			throw new ProvisioningError(
				"Could not read the server response.",
				"network",
			);
		}
	}

	function createEnrollmentClient({ baseUrl, fetchImpl }) {
		const root = validateGatewayBaseUrl(normalizeGatewayBaseUrl(baseUrl));
		async function request(path, { method, token, body, expected }) {
			const headers = { Accept: "application/json" };
			if (token) headers.Authorization = `Bearer ${token}`;
			if (body !== undefined) headers["Content-Type"] = "application/json";
			let response;
			try {
				if (typeof fetchImpl !== "function") throw new TypeError("No fetch");
				const requestUrl = `${root}${path}`;
				response = await fetchImpl(requestUrl, {
					method,
					headers,
					// These fixed API endpoints do not redirect. In particular, never
					// forward a 307/308 body or bearer token to another origin.
					redirect: "error",
					...(body === undefined ? {} : { body: JSON.stringify(body) }),
				});
				// Also enforce the boundary for injected/legacy fetch transports that
				// do not implement Request.redirect but expose the final response URL.
				if (response.url && new URL(response.url).origin !== root) {
					throw new TypeError("Cross-origin redirect");
				}
			} catch {
				throw new ProvisioningError(
					"Couldn't reach the server. Check your connection and try again.",
					"network",
				);
			}
			const text = await responseText(response);
			let payload = null;
			let malformed = false;
			if (expected !== 204 && text) {
				try {
					payload = JSON.parse(text);
				} catch {
					malformed = true;
				}
			}
			// The status decides first: a wrong status is an HTTP error whatever
			// the body is (an HTML 503 from a proxy keeps its status and its
			// Retry-After), and only an expected status can be malformed JSON.
			if (response.status !== expected) {
				const details = isObject(payload?.error) ? payload.error : {};
				// Mobile parity: the server's own wording is shown when present.
				const error = new ProvisioningError(
					typeof details.message === "string" && details.message.trim()
						? details.message.trim().slice(0, 300)
						: `The server rejected the enrollment request (${response.status}).`,
					"http",
					response.status,
				);
				// A body reason is trusted only on a 4xx (lib/http-reason.js).
				error.reason = HttpReason.httpReason(response.status, details.reason);
				const retryAfter = response.headers?.get?.("Retry-After");
				if (retryAfter && Number.isFinite(Number(retryAfter))) {
					error.retryAfterMs = Math.max(0, Number(retryAfter) * 1000);
				}
				throw error;
			}
			if (malformed) {
				throw new ProvisioningError(
					"The server returned malformed JSON.",
					"malformed",
					response.status,
				);
			}
			if (expected === 204) return null;
			if (isObject(payload) && payload.status === "success")
				return payload.data;
			return payload;
		}
		const enrollmentPath = (id) => `/v1/enrollments/${encodeURIComponent(id)}`;
		return {
			start: (body) =>
				request("/v1/enrollments", {
					method: "POST",
					body,
					expected: 202,
				}),
			poll: (enrollmentId, pollToken) =>
				request(enrollmentPath(enrollmentId), {
					method: "GET",
					token: pollToken,
					expected: 200,
				}),
			resend: (enrollmentId, pollToken) =>
				request(`${enrollmentPath(enrollmentId)}/resend`, {
					method: "POST",
					token: pollToken,
					expected: 204,
				}),
			cancel: (enrollmentId, pollToken) =>
				request(enrollmentPath(enrollmentId), {
					method: "DELETE",
					token: pollToken,
					expected: 204,
				}),
		};
	}

	// The live enrollment transport: every request is performed by the main
	// process (no renderer CORS) through one fixed IPC method. Failures come
	// back as {ok:false, error:{reason, message, status, ...}} and are mapped
	// onto the same error shape the fetch client throws, so polling applies
	// one rule to both: a network failure or any status outside
	// 401/403/404/410 keeps retrying.
	function createIpcEnrollmentClient(invoke) {
		async function call(request) {
			let outcome;
			try {
				outcome = await invoke(request);
			} catch {
				outcome = null;
			}
			if (isObject(outcome) && outcome.ok === true) return outcome.data;
			const details = isObject(outcome?.error) ? outcome.error : {};
			const reason =
				typeof details.reason === "string" && details.reason
					? details.reason
					: "server";
			const error =
				reason === "network"
					? new ProvisioningError(
							"Couldn't reach the server. Check your connection and try again.",
							"network",
						)
					: new ProvisioningError(
							typeof details.message === "string" && details.message
								? details.message
								: "The server rejected the enrollment request.",
							"http",
							Number.isFinite(details.status) ? details.status : 0,
						);
			error.reason = reason;
			if (Number.isFinite(details.retryAfterMs)) {
				error.retryAfter = details.retryAfterMs / 1000;
				error.retryAfterMs = details.retryAfterMs;
			}
			if (Number.isFinite(details.serverTime)) {
				error.serverTime = details.serverTime;
			}
			throw error;
		}
		return {
			start: (body) => call({ operation: "start", body }),
			poll: (enrollmentId, pollToken) =>
				call({ operation: "poll", enrollmentId, pollToken }),
			resend: (enrollmentId, pollToken) =>
				call({ operation: "resend", enrollmentId, pollToken }),
			cancel: (enrollmentId, pollToken) =>
				call({ operation: "cancel", enrollmentId, pollToken }),
		};
	}

	// Authored wording for secure-storage failures. Storage is app-managed
	// (AES-256-GCM under userData), so failures are local I/O or corruption,
	// never an OS-keyring requirement.
	async function secureIdentity(ensurePublicKey) {
		try {
			if (typeof ensurePublicKey !== "function") throw new Error("unavailable");
			const identity = await ensurePublicKey();
			const key = normalizePublicKey(identity?.publicKey);
			if (!key || !UUID_RE.test(identity.installId)) {
				throw new Error("invalid identity");
			}
			return { installId: identity.installId, publicKey: key };
		} catch (error) {
			console.warn(
				"Secure enrollment storage failed:",
				error?.message || "unknown error",
			);
			// IPC carries only the main process's message, so a damaged
			// record or key is recognised by its wording. It never heals on a
			// restart; Clear All Saved Data replaces it.
			if (/corrupt/i.test(String(error?.message || ""))) {
				throw new ProvisioningError(
					"VoiceTel's saved device data is damaged. " +
						"Use Clear All Saved Data in Settings, then verify again.",
					"secure_storage",
				);
			}
			throw new ProvisioningError(
				"VoiceTel couldn't access its encrypted device storage. " +
					"Check that the app folder is writable, then restart VoiceTel.",
				"secure_storage",
			);
		}
	}

	function initialView(ready = true) {
		return {
			state: "idle",
			message: "",
			tone: "neutral",
			number: "",
			panelMode: "email",
			pending: false,
			resending: false,
			resent: false,
			ready,
		};
	}

	function errorMessage(error, polling = false) {
		if (error && error.kind === "network") {
			return polling
				? "Connection interrupted. Retrying verification…"
				: "Couldn't reach the server. Check your connection and try again.";
		}
		if (error && error.kind === "http") {
			if (!polling) return error.message;
			return isRetryable(error)
				? "Server temporarily unavailable. Retrying verification…"
				: "This verification is no longer available. Try again.";
		}
		if (polling && error && error.kind === "malformed") {
			return "Invalid server response. Retrying verification…";
		}
		// Only authored messages pass through: server text or this module's
		// own ProvisioningError wording. Raw local exceptions are diagnostics
		// and never reach the panel.
		if (error instanceof ProvisioningError) return error.message;
		return "Verification failed. Try again.";
	}

	// Delay before the next poll after `failures` consecutive retryable
	// failures (operator policy, the same in all three VoiceTel apps): the
	// poll interval doubled per failure, capped at 60 s, and at least the
	// server's Retry-After. The gateway's front line bans client IPs by HTTP
	// error rate, so a failing endpoint must not see a fixed-interval stream.
	function pollRetryDelay(interval, failures, retryAfterMs) {
		const backoff = Math.min(MAX_POLL_BACKOFF_MS, interval * 2 ** failures);
		return Number.isFinite(retryAfterMs) && retryAfterMs > backoff
			? retryAfterMs
			: backoff;
	}

	function isRetryable(error) {
		if (!error) return false;
		if (error.kind === "network" || error.kind === "malformed") return true;
		if (error.kind !== "http") return false;
		// Messages parity: 401/403/404/410 end the enrollment; 429, 5xx and
		// any other status keep retrying like the mobile app.
		return (
			!TERMINAL_POLL_STATUSES.has(error.status) ||
			NON_TERMINAL_POLL_REASONS.has(error.reason)
		);
	}

	class ProvisioningController {
		constructor(options) {
			this.storage = options.storage;
			this.ensurePublicKey = options.ensurePublicKey;
			this.saveDevice = options.saveDevice;
			this.checkDevice = options.checkDevice || (async () => null);
			this.onDeviceState = options.onDeviceState || function () {};
			this.metadata = {
				platform: options.metadata.platform,
				appId: options.metadata.appId,
				appVersion: options.metadata.appVersion,
				osVersion: options.metadata.osVersion,
				deviceModel: options.metadata.deviceModel,
				...(options.metadata.deviceName
					? { deviceName: options.metadata.deviceName }
					: {}),
			};
			this.client =
				options.client ||
				createEnrollmentClient({
					baseUrl: options.baseUrl,
					fetchImpl: options.fetchImpl,
				});
			this.sanitizeDisplayName =
				options.sanitizeDisplayName || sanitizeCallingName;
			this.onChange = options.onChange || function () {};
			this.onApproved = options.onApproved || function () {};
			// Optional live device context ({active, number}) from the remote
			// device controller. Mirrors the mobile guards: no new enrollment
			// while the device is Active, and re-verification must reuse the
			// enrolled number.
			this.getDeviceContext =
				typeof options.getDeviceContext === "function"
					? options.getDeviceContext
					: null;
			// Never store the browser's timer functions as methods: calling
			// window.setTimeout with this controller as the receiver throws
			// "Illegal invocation" in Chromium (Node does not check, so only
			// the packaged app failed). Call them as plain functions.
			const setTimer = options.setTimeout || globalThis.setTimeout;
			const clearTimer = options.clearTimeout || globalThis.clearTimeout;
			this.setTimeout = (callback, delay) => setTimer(callback, delay);
			this.clearTimeout = (handle) => clearTimer(handle);
			const clock = options.now || Date.now;
			this.now = () => clock();
			this.cancelTimeoutMs = options.cancelTimeoutMs ?? 2000;
			this.ready = options.ready !== false;
			this.view = initialView(this.ready);
			this.pending = null;
			this.installId = null;
			this.generation = 0;
			this.timer = null;
			this.expiryTimer = null;
			this.startPromise = null;
			this.resumePromise = null;
			this.pollPromise = null;
			this.resendPromise = null;
			this.cancelPromise = null;
			this.clearPromise = null;
			this.clearing = false;
			this.resent = false;
			// Consecutive retryable poll failures of the current enrollment.
			this.pollFailures = 0;
			this.remoteCancelGenerations = new Set();
			// Every storage operation, including the whole-store Clear All callback,
			// joins this queue. A delayed old write therefore finishes BEFORE the
			// store clear and final key removal, never after them.
			this.storageQueue = Promise.resolve();
		}

		_emit(patch) {
			this.view = { ...this.view, ...patch };
			this.onChange({ ...this.view });
		}

		_current(generation) {
			return generation === this.generation;
		}

		_assertCurrent(generation) {
			if (!this._current(generation)) throw new StaleOperation();
		}

		_storageOperation(operation) {
			const result = this.storageQueue.then(operation);
			this.storageQueue = result.catch(() => {});
			return result;
		}

		_releasePendingOperations() {
			if (this.timer) this.clearTimeout(this.timer);
			this.timer = null;
			if (this.expiryTimer) this.clearTimeout(this.expiryTimer);
			this.expiryTimer = null;
			this.pollPromise = null;
			this.resendPromise = null;
		}

		_invalidate(remoteCancel = false) {
			const pending = this.pending;
			if (remoteCancel) this.remoteCancelGenerations.add(this.generation);
			const generation = ++this.generation;
			if (this.timer) this.clearTimeout(this.timer);
			this.timer = null;
			this._releasePendingOperations();
			this.pending = null;
			return { pending, generation };
		}

		_bestEffortCancel(pending) {
			if (!pending) return Promise.resolve();
			let timer;
			const request = Promise.resolve()
				.then(() => this.client.cancel(pending.enrollmentId, pending.pollToken))
				.catch(() => {});
			const deadline = new Promise((resolve) => {
				timer = this.setTimeout(resolve, this.cancelTimeoutMs);
			});
			return Promise.race([request, deadline]).finally(() => {
				if (timer !== undefined) this.clearTimeout(timer);
			});
		}

		async _removeProvisioningKeysDirect() {
			for (const key of [PENDING_KEY, INSTALL_ID_KEY]) {
				try {
					await this.storage.removeItem(key);
				} catch {}
			}
		}

		_markReady() {
			if (this.ready) return;
			this.ready = true;
			this._emit({ ready: true });
		}

		_pendingView(message = "Waiting for approval…") {
			return {
				state: "pending",
				message,
				tone: "neutral",
				number: this.pending.number,
				panelMode: this.pending.panelMode,
				pending: true,
				resending: false,
				resent: this.resent,
			};
		}

		_deviceContext() {
			if (typeof this.getDeviceContext !== "function") return null;
			try {
				const context = this.getDeviceContext();
				return isObject(context) ? context : null;
			} catch {
				return null;
			}
		}

		async _ensureIdentity(generation) {
			const identity = await secureIdentity(this.ensurePublicKey);
			this._assertCurrent(generation);
			this.installId = identity.installId;
			return identity;
		}

		async _rejectMismatchedPending(pending, generation) {
			const identity = await this._ensureIdentity(generation);
			if (
				pending.installId === identity.installId &&
				samePublicKey(pending.publicKey, identity.publicKey)
			) {
				return identity;
			}
			await this._bestEffortCancel(pending);
			await this._storageOperation(() => this.storage.removeItem(PENDING_KEY));
			this._assertCurrent(generation);
			this.pending = null;
			this._emit({
				state: "error",
				message: "Saved verification used a different secure key. Start again.",
				tone: "error",
				pending: false,
			});
			return null;
		}

		start(rawNumber) {
			if (this.startPromise) return this.startPromise;
			if (this.clearing) return Promise.resolve(false);
			if (!this.ready || this.resumePromise) {
				this._emit({
					state: "error",
					message: "Settings are still loading. Try again in a moment.",
					tone: "error",
					pending: false,
				});
				return Promise.resolve(false);
			}
			if (this.pending) return Promise.resolve(false);
			// Messages parity: an already-Active device is never re-enrolled;
			// Disconnect (or a server re-verify) comes first. The panel keeps
			// the button disabled, so this is the belt to that braces.
			if (this._deviceContext()?.active) return Promise.resolve(false);
			const generation = ++this.generation;
			const operation = this._start(rawNumber, generation).catch((error) => {
				if (error instanceof StaleOperation || !this._current(generation)) {
					return false;
				}
				this._emit({
					state: "error",
					message: errorMessage(error),
					tone: "error",
					pending: false,
					resending: false,
				});
				return false;
			});
			this.startPromise = operation;
			operation.finally(() => {
				if (this.startPromise === operation) this.startPromise = null;
			});
			return operation;
		}

		async _start(rawNumber, generation) {
			const number = normalizePhoneNumber(rawNumber);
			if (!isValidEnrollmentNumber(number)) {
				throw new ProvisioningError(
					"Enter a valid 10-digit VoiceTel phone number.",
					"input",
				);
			}
			// Messages parity: re-verification must reuse the enrolled number.
			const deviceNumber = this._deviceContext()?.number;
			if (deviceNumber && normalizePhoneNumber(deviceNumber) !== number) {
				throw new ProvisioningError(
					"Re-verification must use the enrolled phone number.",
					"input",
				);
			}
			this._emit({
				state: "starting",
				message: "Requesting verification…",
				tone: "neutral",
				number,
				pending: false,
				resending: false,
				resent: false,
			});
			const identity = await this._ensureIdentity(generation);
			const started = await this.client.start({
				number,
				installId: identity.installId,
				publicKey: identity.publicKey,
				...this.metadata,
			});
			if (!this._current(generation)) {
				if (
					this.remoteCancelGenerations.has(generation) &&
					isObject(started) &&
					typeof started.enrollmentId === "string" &&
					started.enrollmentId &&
					typeof started.pollToken === "string" &&
					started.pollToken
				) {
					await this._bestEffortCancel(started);
				}
				throw new StaleOperation();
			}
			const pending = {
				...validateStartResponse(started, this.now()),
				number,
				installId: identity.installId,
				publicKey: identity.publicKey,
			};
			try {
				await this._storageOperation(() =>
					this.storage.setItem(PENDING_KEY, JSON.stringify(pending)),
				);
			} catch (error) {
				await this._bestEffortCancel(pending);
				throw error;
			}
			if (!this._current(generation)) {
				if (this.remoteCancelGenerations.has(generation)) {
					await this._bestEffortCancel(pending);
				}
				throw new StaleOperation();
			}
			this.pending = pending;
			this.pollFailures = 0;
			this._emit(this._pendingView());
			this._armExpiry();
			this._armPoll(0);
			return true;
		}

		resume() {
			if (this.clearing) return Promise.resolve(false);
			if (this.resumePromise) return this.resumePromise;
			if (this.startPromise) return Promise.resolve(false);
			if (this.pending) {
				this._markReady();
				return Promise.resolve(true);
			}
			const generation = ++this.generation;
			const operation = this._resume(generation).catch((error) => {
				if (error instanceof StaleOperation || !this._current(generation)) {
					return false;
				}
				this._emit({
					state: "error",
					message: errorMessage(error),
					tone: "error",
					pending: false,
				});
				return false;
			});
			this.resumePromise = operation;
			operation.finally(() => {
				if (this.resumePromise === operation) this.resumePromise = null;
				this._markReady();
			});
			return operation;
		}

		async _resume(generation) {
			const raw = await this._storageOperation(() =>
				this.storage.getItem(PENDING_KEY),
			);
			this._assertCurrent(generation);
			if (raw === null || raw === undefined) return false;
			const pending = parsePendingRecord(raw);
			if (!pending) {
				let legacy = null;
				try {
					const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
					if (
						isObject(parsed) &&
						typeof parsed.enrollmentId === "string" &&
						parsed.enrollmentId &&
						typeof parsed.pollToken === "string" &&
						parsed.pollToken
					) {
						legacy = parsed;
					}
				} catch {}
				await this._bestEffortCancel(legacy);
				await this._storageOperation(() =>
					this.storage.removeItem(PENDING_KEY),
				);
				this._assertCurrent(generation);
				this._emit({
					state: "error",
					message: "Saved verification was invalid or legacy. Start again.",
					tone: "error",
					pending: false,
				});
				return false;
			}
			const identity = await this._rejectMismatchedPending(pending, generation);
			if (!identity) return false;
			if (pending.expiresAt <= this.now()) {
				// Mobile parity: release the server-side enrollment too.
				await this._bestEffortCancel(pending);
				await this._storageOperation(() =>
					this.storage.removeItem(PENDING_KEY),
				);
				this._assertCurrent(generation);
				this._emit({
					state: "expired",
					message: "Verification expired. Try again.",
					tone: "error",
					number: pending.number,
					pending: false,
				});
				return false;
			}
			this.pending = pending;
			this.pollFailures = 0;
			this._emit(this._pendingView());
			this._armExpiry();
			this._armPoll(0);
			return true;
		}

		_armPoll(delay) {
			if (this.timer || this.pollPromise || !this.pending) return;
			const generation = this.generation;
			const wait = Math.max(
				0,
				Math.min(delay, this.pending.expiresAt - this.now()),
			);
			this.timer = this.setTimeout(() => {
				this.timer = null;
				if (!this._current(generation) || !this.pending) return;
				const operation = this._poll(generation).then((nextDelay) => {
					if (this.pollPromise === operation) this.pollPromise = null;
					if (nextDelay !== null && this._current(generation) && this.pending) {
						this._armPoll(nextDelay);
					}
				});
				this.pollPromise = operation;
			}, wait);
		}

		_armExpiry() {
			if (this.expiryTimer) this.clearTimeout(this.expiryTimer);
			this.expiryTimer = null;
			if (!this.pending) return;
			const pending = this.pending;
			const generation = this.generation;
			const wait = Math.max(0, pending.expiresAt - this.now());
			this.expiryTimer = this.setTimeout(() => {
				this.expiryTimer = null;
				if (!this._current(generation) || this.pending !== pending) return;
				// Tolerate a clock adjustment backwards without expiring early.
				if (pending.expiresAt > this.now()) {
					this._armExpiry();
					return;
				}
				this._terminal(
					generation,
					"expired",
					"Verification expired. Try again.",
				).catch(() => {});
			}, wait);
		}

		async _clearPendingStorage(generation) {
			try {
				await this._storageOperation(() =>
					this.storage.removeItem(PENDING_KEY),
				);
			} catch {
				// A later poll of a collected/denied enrollment terminates too. Do
				// not leave a rejected promise or keep polling because storage failed.
			}
			return this._current(generation);
		}

		async _terminal(generation, state, message, tone = "error") {
			this._releasePendingOperations();
			this.pending = null;
			this.resent = false;
			await this._clearPendingStorage(generation);
			if (!this._current(generation)) return null;
			this._emit({
				state,
				message,
				tone,
				pending: false,
				resending: false,
				resent: false,
			});
			return null;
		}

		async _poll(generation) {
			const pending = this.pending;
			if (!pending) return null;
			let payload;
			try {
				if (pending.expiresAt <= this.now()) {
					return this._terminal(
						generation,
						"expired",
						"Verification expired. Try again.",
					);
				}
				const identity = await this._rejectMismatchedPending(
					pending,
					generation,
				);
				if (!identity || this.pending !== pending) return null;
				payload = await this.client.poll(
					pending.enrollmentId,
					pending.pollToken,
				);
				this._assertCurrent(generation);
				if (this.pending !== pending) return null;
				const result = validatePendingPoll(payload);
				if (result.state === "pending") {
					this.pollFailures = 0;
					pending.interval = result.interval;
					// Messages parity: a missing or non-positive expiresIn
					// keeps the last known expiry instead of failing the
					// response; the expiry timer still bounds the wait.
					if (result.expiresIn !== null) {
						pending.expiresAt = this.now() + result.expiresIn * 1000;
					}
					this._armExpiry();
					this.resent = false;
					await this._storageOperation(() =>
						this.storage.setItem(PENDING_KEY, JSON.stringify(pending)),
					);
					this._assertCurrent(generation);
					this._emit(this._pendingView());
					return result.interval;
				}
				if (result.state === "denied") {
					return this._terminal(
						generation,
						"denied",
						"This phone was not approved. Try again.",
					);
				}
				if (result.state === "expired") {
					return this._terminal(
						generation,
						"expired",
						"Verification expired. Try again.",
					);
				}
				const approval = normalizeApprovedResponse(
					payload,
					this.sanitizeDisplayName,
					pending.number,
				);
				try {
					if (typeof this.saveDevice !== "function") {
						throw new Error("Secure device storage is unavailable.");
					}
					await this.saveDevice({
						...approval,
						expectedNumber: pending.number,
					});
					this._assertCurrent(generation);
				} catch (error) {
					if (error instanceof StaleOperation || !this._current(generation)) {
						return null;
					}
					// Messages parity: keep retrying the secure save on every
					// poll. Pending remains stored, so approval stays
					// recoverable and never silently disappears.
					this._emit({
						state: "save_failed",
						message: "Approval is ready, but secure storage failed. Retrying…",
						tone: "error",
						pending: true,
						resending: false,
					});
					return pending.interval;
				}
				this._releasePendingOperations();
				this.pending = null;
				await this._clearPendingStorage(generation);
				this._assertCurrent(generation);
				// Decide first-ever vs re-verification BEFORE the device state
				// is applied: applying it records the number, which would make
				// every approval look like a re-verification.
				const reverified = !!this._deviceContext()?.number;
				await this.onApproved(approval.sip);
				this._assertCurrent(generation);
				let deviceState = null;
				try {
					deviceState = await this.checkDevice();
				} catch {
					// The device is saved; the remote controller keeps checking.
					deviceState = { state: "error", number: pending.number };
				}
				this._assertCurrent(generation);
				this.onDeviceState(deviceState);
				if (deviceState?.state !== "active") {
					// Mobile parity (activateIdentity): approval is stored, but
					// the first token has not confirmed the device as Active.
					this._emit({
						state: "approved",
						message:
							"The device is saved, but its connection state is still pending. Retrying…",
						tone: "error",
						pending: false,
						resending: false,
					});
					return null;
				}
				// Messages parity: a first-ever approval stays review-then-
				// Register; a re-verification completes without extra steps
				// (the remote controller restores any prior registration).
				this._emit({
					state: "approved",
					message: reverified
						? "Approved and securely saved. Re-verification complete."
						: "Approved and securely saved. Review the populated credentials, then click Register. Nothing was registered automatically.",
					tone: "success",
					pending: false,
					resending: false,
				});
				return null;
			} catch (error) {
				if (error instanceof StaleOperation || !this._current(generation)) {
					return null;
				}
				if (isRetryable(error)) {
					this.pollFailures += 1;
					this._emit(this._pendingView(errorMessage(error, true)));
					return pollRetryDelay(
						pending.interval,
						this.pollFailures,
						error.retryAfterMs,
					);
				}
				return this._terminal(generation, "error", errorMessage(error, true));
			}
		}

		resend() {
			if (!this.pending) return Promise.resolve(false);
			if (this.resendPromise) return this.resendPromise;
			const generation = this.generation;
			const pending = this.pending;
			this._emit({
				...this._pendingView("Resending verification email…"),
				resending: true,
			});
			const operation = this.client
				.resend(pending.enrollmentId, pending.pollToken)
				.then(() => {
					if (this._current(generation) && this.pending === pending) {
						this.resent = true;
						this._emit(this._pendingView("Verification email sent again."));
					}
					return true;
				})
				.catch((error) => {
					if (this._current(generation) && this.pending === pending) {
						this._emit(
							this._pendingView(
								`${errorMessage(error)} Verification is still pending.`,
							),
						);
					}
					return false;
				})
				.finally(() => {
					if (this.resendPromise === operation) {
						this.resendPromise = null;
					}
				});
			this.resendPromise = operation;
			return operation;
		}

		cancel() {
			if (this.clearing) return this.clearPromise;
			if (this.cancelPromise) return this.cancelPromise;
			const { pending, generation } = this._invalidate(true);
			this._emit({
				state: "cancelling",
				message: "Cancelling verification…",
				tone: "neutral",
				pending: !!pending,
				resending: false,
			});
			const operation = (async () => {
				try {
					await this._storageOperation(() =>
						this.storage.removeItem(PENDING_KEY),
					);
				} catch {}
				await this._bestEffortCancel(pending);
				if (this._current(generation)) {
					this._emit({
						state: "cancelled",
						message: "Verification cancelled.",
						tone: "neutral",
						pending: false,
						resending: false,
					});
				}
				return true;
			})();
			this.cancelPromise = operation;
			operation.finally(() => {
				if (this.cancelPromise === operation) this.cancelPromise = null;
			});
			return operation;
		}

		// A notice from the remote device controller (for example a revoked
		// device). An enrollment in progress owns the status line.
		showNotice(message, tone = "neutral") {
			if (
				this.pending ||
				this.startPromise ||
				this.cancelPromise ||
				this.clearing
			) {
				return false;
			}
			this._emit({
				state: tone === "error" ? "error" : "idle",
				message,
				tone,
				pending: false,
				resending: false,
			});
			return true;
		}

		// Clear All is deliberately different from ordinary renderer teardown:
		// invalidate immediately, remove local state even if DELETE fails, cancel
		// the captured enrollment with a bounded wait, then clear the whole store
		// in the storage queue and remove our keys once more as a final barrier.
		clearAll(clearStorage) {
			if (this.clearPromise) return this.clearPromise;
			const { pending } = this._invalidate(true);
			this.clearing = true;
			this.installId = null;
			this.resent = false;
			this.startPromise = null;
			this.resumePromise = null;
			this.pollPromise = null;
			this.resendPromise = null;
			this.cancelPromise = null;
			this.view = initialView(this.ready);
			this.onChange({ ...this.view });
			const operation = this._storageOperation(async () => {
				await this._removeProvisioningKeysDirect();
				await this._bestEffortCancel(pending);
				try {
					if (typeof clearStorage === "function") await clearStorage();
				} finally {
					await this._removeProvisioningKeysDirect();
				}
			});
			this.clearPromise = operation;
			operation.then(
				() => {
					this.clearPromise = null;
					this.clearing = false;
				},
				() => {
					this.clearPromise = null;
					this.clearing = false;
				},
			);
			return operation;
		}

		// Ordinary page teardown only invalidates this page's callbacks/timers.
		// It performs no DELETE and no removal, so a fresh renderer can resume the
		// persisted pending enrollment. Writes already in the queue may finish.
		reset() {
			this._invalidate();
			this.installId = null;
			this.resent = false;
			this.startPromise = null;
			this.resumePromise = null;
			this.pollPromise = null;
			this.resendPromise = null;
			this.cancelPromise = null;
			this.view = initialView(this.ready);
			this.onChange({ ...this.view });
		}
	}

	// Small DOM renderer kept here so every UI state is unit-testable. It only
	// changes the provisioning panel, never the credential fields or SIP state.
	// view.device ({active, reverify}) mirrors the mobile panel: Verify is
	// disabled and re-labelled from the remote device state.
	function renderProvisioningView(elements, view) {
		const starting = view.state === "starting";
		const device = isObject(view.device) ? view.device : {};
		const deviceActive = device.active === true;
		const deviceReverify = device.reverify === true;
		const unavailable = view.ready === false || starting || view.pending;
		elements.startBtn.disabled = unavailable || deviceActive;
		elements.startBtn.textContent = starting
			? "Requesting…"
			: view.pending
				? "Waiting for Approval"
				: deviceReverify
					? "Verify Again"
					: "Verify Phone Number";
		// Messages parity: the number input is editable whenever the panel is
		// not busy, even on an Active device (mobile keeps it editable and
		// only blocks the button).
		elements.numberInput.disabled = unavailable;
		// Only ever DISPLAY a number here; an idle re-render must never clear
		// what the user is typing (a non-empty number normalizes the field
		// after start and restores it on resume, exactly like mobile).
		if (view.number && view.number !== elements.numberInput.value) {
			elements.numberInput.value = view.number;
		}
		elements.verificationPanel.hidden = !view.pending;
		elements.verificationText.textContent =
			view.panelMode === "email"
				? view.resent
					? "Email resent. Open the email sent to the account holder to approve this phone."
					: "Open the email sent to the account holder to approve this phone."
				: "Waiting for approval…";
		elements.resendBtn.hidden = view.panelMode !== "email";
		elements.resendBtn.disabled = view.resending;
		elements.resendBtn.textContent = view.resending
			? "Resending…"
			: "Resend Email";
		elements.cancelBtn.disabled = view.state === "cancelling";
		elements.status.textContent = view.message;
		elements.status.dataset.tone = view.tone;
		elements.status.hidden = !view.message;
	}

	// The complete response has already been validated before this function is
	// called. Resolve every target first so a missing element cannot produce a
	// partial import. Assigning .value dispatches no input/change events.
	function applyApprovedFields(document, fields, hooks = {}) {
		const updates = SIP_FIELDS.filter((key) => own(fields, key)).map((key) => [
			document.getElementById(key),
			key,
		]);
		for (const [element, key] of updates) {
			if (!element) throw new Error(`Missing SIP settings field: ${key}`);
		}
		if (hooks.before) hooks.before();
		try {
			for (const [element, key] of updates) element.value = fields[key];
		} finally {
			if (hooks.after) hooks.after();
		}
	}

	return {
		DEFAULT_GATEWAY_BASE_URL,
		INSTALL_ID_KEY,
		PENDING_KEY,
		DEFAULT_POLL_INTERVAL_MS,
		MIN_POLL_INTERVAL_MS,
		MAX_POLL_INTERVAL_MS,
		MAX_POLL_BACKOFF_MS,
		SIP_FIELDS,
		ProvisioningError,
		ProvisioningController,
		normalizeGatewayBaseUrl,
		normalizePhoneNumber,
		isValidEnrollmentNumber,
		normalizeCallerId,
		isValidE164,
		normalizeApprovedResponse,
		safePollInterval,
		pollRetryDelay,
		positiveExpirySeconds,
		validateStartResponse,
		parsePendingRecord,
		validatePendingPoll,
		createEnrollmentClient,
		createIpcEnrollmentClient,
		secureIdentity,
		normalizePublicKey,
		samePublicKey,
		renderProvisioningView,
		applyApprovedFields,
	};
});
