// Pure, side-effect-free helpers extracted from index.html so the renderer's
// core SIP logic (transport config, mute toggle, hangup sequencing, and the
// stable Contact identity) can be unit tested without an Electron/DOM/SIP
// runtime. Mirrors the voiceml-phone-desktop lib/renderer-helpers.js so the two
// desktops stay symmetric; this carrier build omits the tenant-provisioning /
// domain-derivation helpers (it registers to a fixed carrier endpoint).
//
// UMD: in the renderer this loads as a plain <script> and assigns
// window.RendererHelpers; under Node/Vitest it is a CommonJS module. The inline
// renderer delegates to these so there is a single source of truth (no drift).
(function (factory) {
	const api = factory();
	// Environment detection: one of these branches is unreachable in whichever
	// runtime loads the file (Node/Vitest reaches CommonJS; the browser <script>
	// reaches window), so it is excluded from coverage. The behavior is still
	// asserted by the "UMD wrapper" test.
	/* v8 ignore start */
	if (typeof module === "object" && module.exports) {
		module.exports = api;
	}
	if (typeof window !== "undefined") {
		window.RendererHelpers = api;
	}
	/* v8 ignore stop */
})(function () {
	"use strict";

	// Fixed Contact host (TEST-NET-1, RFC 5737 — never routable). sip.js 0.15's
	// hackIpInContact:true randomizes 192.0.2.<1-254> on every UA rebuild; pinning
	// it (with a stable contactName) keeps the Contact URI byte-identical so a
	// re-register refreshes ONE usrloc binding instead of orphaning the old one.
	const STABLE_CONTACT_HOST = "192.0.2.1";
	// A persisted Contact user-part is a 6-32 char lowercase-alphanumeric token.
	const CONTACT_USER_PATTERN = /^[a-z0-9]{6,32}$/;

	function applyAudioCodecPolicy(description) {
		const excluded = /^(?:red|g722)$/i;
		description.sdp = description.sdp
			.split(/\r\n(?=m=)/)
			.map((section) => {
				if (!section.startsWith("m=audio")) return section;
				const lines = section.split("\r\n");
				const removed = new Set();
				const opus = new Set();
				for (const line of lines) {
					const rtpmap = /^a=rtpmap:(\d+) ([^/\s]+)/.exec(line);
					if (rtpmap && excluded.test(rtpmap[2])) removed.add(rtpmap[1]);
					if (rtpmap && /^opus$/i.test(rtpmap[2])) opus.add(rtpmap[1]);
				}
				const [media, port, proto, ...payloads] = lines[0].split(" ");
				const kept = payloads.filter((payload) => !removed.has(payload));
				lines[0] = [
					media,
					port,
					proto,
					...kept.filter((payload) => opus.has(payload)),
					...kept.filter((payload) => !opus.has(payload)),
				].join(" ");
				return lines
					.filter((line) => {
						const attribute = /^a=(?:rtpmap|fmtp|rtcp-fb):(\d+)/.exec(line);
						return !attribute || !removed.has(attribute[1]);
					})
					.join("\r\n");
			})
			.join("\r\n");
		return Promise.resolve(description);
	}

	// SIP.js 0.15 recognizes maxReconnectionAttempts / reconnectionTimeout /
	// keepAliveInterval. The pre-fix wsServer* names were silently ignored, so
	// the socket never auto-reconnected (defaults: 3 attempts, keepalive off);
	// these are the working names. Values match the device-verified mobile twin.
	function buildTransportOptions(server) {
		return {
			wsServers: [server],
			traceSip: true,
			maxReconnectionAttempts: 15,
			reconnectionTimeout: 4,
			keepAliveInterval: 30,
		};
	}

	function sipResponseParts(response) {
		const source = response || {};
		return {
			statusCode: source.statusCode ?? source.status_code,
			reasonPhrase: source.reasonPhrase ?? source.reason_phrase,
		};
	}

	function formatCallDuration(startTime, nowMs) {
		if (!Number.isFinite(startTime) || !Number.isFinite(nowMs)) return "00:00";
		const elapsed = Math.max(0, Math.floor((nowMs - startTime) / 1000));
		const minutes = Math.floor(elapsed / 60);
		const seconds = elapsed % 60;
		return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
	}

	// Compute + apply a mute toggle against an RTCPeerConnection. Flips the mute
	// state first, then applies mute and hold together (held audio stays disabled
	// even when unmuted). Guards a missing peer connection so the mute
	// button can never throw. Returns { changed, muted }: changed=false means
	// there was no peer connection and the caller should leave its state alone.
	function applyMuteToggle(pc, wasMuted, onHold) {
		if (!pc || typeof pc.getSenders !== "function") {
			return { changed: false, muted: wasMuted };
		}
		const nowMuted = !wasMuted;
		pc.getSenders().forEach((sender) => {
			if (sender.track && sender.track.kind === "audio") {
				sender.track.enabled = onHold ? false : !nowMuted;
			}
		});
		return { changed: true, muted: nowMuted };
	}

	// State-aware hangup sequencing. terminate() is direction/state-aware in
	// sip.js 0.15 (BYE when established, CANCEL/reject before answer). The old
	// `hasAnswer ? bye() : cancel()` called caller-side cancel() on an answered
	// inbound session, which throws and aborts the hangup. On failure fall back
	// to bye(), and if that also throws, run onTeardown() so the UI is never
	// stuck on a dead call. Returns which path was taken.
	function runHangup(session, handlers) {
		const h = handlers || {};
		const logFn = typeof h.log === "function" ? h.log : function () {};
		if (!session) {
			logFn("⚠️ No currentSession to hang up");
			return "none";
		}
		try {
			session.terminate();
			logFn("SIP termination sent (BYE/CANCEL per state)");
			return "terminate";
		} catch (e) {
			logFn(`terminate() failed: ${e.message}; trying bye()`);
			try {
				session.bye();
				logFn("SIP BYE sent (fallback)");
				return "bye";
			} catch (e2) {
				logFn(`bye() failed too: ${e2.message}; local teardown`);
				if (typeof h.onTeardown === "function") h.onTeardown();
				return "teardown";
			}
		}
	}

	// A lowercase-alphanumeric token: 12 chars for the Contact user-part, 22 for
	// the REGISTER Call-ID. Prefers the Web Crypto RNG; falls back to Math.random
	// (this is an identifier, not a secret). Ported from the device-verified
	// mobile twin (generateContactToken).
	function generateContactToken(len = 12) {
		const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
		const rng =
			globalThis.crypto &&
			typeof globalThis.crypto.getRandomValues === "function"
				? globalThis.crypto
				: null;
		let out = "";
		if (rng) {
			const buf = new Uint8Array(len);
			rng.getRandomValues(buf);
			for (let i = 0; i < len; i++) {
				out += alphabet[buf[i] % alphabet.length];
			}
		} else {
			for (let i = 0; i < len; i++) {
				out += alphabet[Math.floor(Math.random() * alphabet.length)];
			}
		}
		return out;
	}

	// REGISTER Call-ID / CSeq across UA rebuilds (mobile registerCallParams).
	// RFC 3261 §10.2.4: a UA SHOULD use the same Call-ID for every REGISTER in a
	// boot cycle, with a CSeq that keeps increasing. sip.js 0.15 keeps a Call-ID
	// only for the life of one UA, and the renderer rebuilds the UA on every
	// resume / network restore / health check, so each rebuild used to register
	// under a fresh random Call-ID. index.html keeps one Call-ID per run and asks
	// these for the CSeq the next UA must start from.
	//
	// The CSeq the next UA starts from: above the last one sent, and never below
	// the clock floor (whole seconds since 2026-01-01 UTC). REGISTERs are far
	// rarer than one a second, so the floor alone keeps the CSeq rising even if a
	// teardown's last CSeq were ever missed; a CSeq that went backwards on the
	// same Call-ID would make the registrar refuse every REGISTER.
	function nextRegisterCseq(lastCseq, nowMs) {
		const floor = Math.floor((nowMs - Date.UTC(2026, 0, 1)) / 1000);
		return Math.max(lastCseq || 0, floor, 1);
	}

	// The highest REGISTER CSeq seen so far, given a UA being torn down. sip.js
	// increments registerContext.request.cseq before every REGISTER it sends (auth
	// retries and the expires=0 that stop() sends included).
	function noteRegisterCseq(lastCseq, ua) {
		const cseq = ua?.registerContext?.request?.cseq;
		return Number.isInteger(cseq) && cseq > (lastCseq || 0) ? cseq : lastCseq;
	}

	function isValidContactUser(user) {
		return typeof user === "string" && CONTACT_USER_PATTERN.test(user);
	}

	// Decide the stable Contact user-part from a (possibly missing/invalid) stored
	// value: reuse a valid persisted token byte-identically (persist:false), else
	// mint a new one to persist (persist:true).
	function chooseContactUser(stored) {
		if (isValidContactUser(stored)) {
			return { user: stored, persist: false };
		}
		return { user: generateContactToken(), persist: true };
	}

	// Resolve the Contact user-part AFTER the async read has completed, given
	// whatever is currently memoized.
	//
	// The warm-up (getStableContactUser) awaits localforage, and the synchronous
	// accessor can mint DURING that await — loadConfig schedules an auto-register
	// on a 500 ms timer before the warm-up is awaited, so a slow read loses the
	// race. A token minted that way is already in the Contact URI of a REGISTER on
	// the wire, and the registrar holds a binding for it. It therefore wins over
	// anything the read returned: adopting it keeps the live binding, whereas
	// overwriting the memo with the stored value would strand that binding and
	// leak one usrloc entry per occurrence — the precise failure the stable
	// Contact mechanism exists to prevent.
	//
	// persist:true on the adopt path re-asserts the write, because the sync
	// accessor's own write may have been issued before the read resolved.
	function resolveContactUser({ memo, stored } = {}) {
		if (isValidContactUser(memo)) {
			return { user: memo, persist: true, adopted: true };
		}
		return { ...chooseContactUser(stored), adopted: false };
	}

	// --- Hold / resume (D-2 / mobile call-controls.js) ----------------------
	// sip.js 0.15.11 hold()/unhold() return undefined and drive the outcome off
	// reinviteAccepted/reinviteFailed events, so the renderer keeps an in-flight
	// latch. These pure helpers hold the decision logic; the renderer owns the
	// sip.js calls, timers, and DOM.

	// Decide whether a hold/resume tap should proceed. A re-INVITE already in
	// flight (ours via holdInFlight, or a session-timer refresh via
	// pendingReinvite) must be ignored — sip.js would warn-and-drop a second
	// sendReinvite and desync state. Otherwise proceed toward the opposite state.
	function planHoldToggle(state) {
		const s = state || {};
		if (s.holdInFlight || s.pendingReinvite) {
			return { proceed: false, reason: "in-flight", desiredHold: !!s.isOnHold };
		}
		return { proceed: true, reason: null, desiredHold: !s.isOnHold };
	}

	// Reconcile the optimistic hold state once sip.js settles the re-INVITE:
	// success keeps the desired state, failure reverts to its opposite.
	function resolveHoldSettle(desiredHold, success) {
		return success ? !!desiredHold : !desiredHold;
	}

	// Apply the hold state to an RTCPeerConnection's audio senders. While held the
	// mic track is disabled regardless of mute; when resumed it follows mute.
	// Guards a missing peer connection (returns changed:false), like applyMuteToggle.
	function applyHoldToSenders(pc, onHold, muted) {
		if (!pc || typeof pc.getSenders !== "function") {
			return { changed: false };
		}
		pc.getSenders().forEach((sender) => {
			if (sender.track && sender.track.kind === "audio") {
				sender.track.enabled = onHold ? false : !muted;
			}
		});
		return { changed: true };
	}

	// --- Blind transfer (D-2 / mobile call-controls.js) ---------------------

	// Strip a raw transfer-target input to digits only; null if there are none
	// (cancelled prompt or non-numeric entry). Mirrors the mobile handling.
	function normalizeTransferTarget(raw) {
		if (raw == null) return null;
		const digits = String(raw).replace(/\D/g, "");
		return digits.length ? digits : null;
	}

	// The VoiceTel dial plan — the same rule as the mobile apps
	// (www/js/helpers.js dialPlanNumber): formatting is stripped, then the
	// destination must be an E.164 number (a leading +, a bare 10-digit
	// North American number read as +1, or bare international digits
	// totalling 8-15 digits with a non-zero first digit) or one of the
	// service codes 911 / 922. Returns the digits to dial, or null.
	function dialPlanNumber(input) {
		if (input == null) return null;
		const raw = String(input);
		const digits = raw.replace(/\D/g, "");
		if (digits === "911" || digits === "922") return digits;
		const candidate =
			raw.trim().startsWith("+") || digits.length !== 10
				? digits
				: "1" + digits;
		return /^[1-9]\d{7,14}$/.test(candidate) ? digits : null;
	}

	// Build the REFER target URI from a digit string and the SIP domain. VoiceTel
	// is a fixed-carrier endpoint, so the domain is SIP_DOMAIN (same as makeCall).
	function buildTransferUri(number, domain) {
		return `sip:${number}@${domain}`;
	}

	function canHold(session) {
		return !!session && session.status === 12;
	}

	// Only a connected call we ANSWERED (incoming) may be blind-transferred; a
	// call we originated is not a supported REFER source. Mirrors the mobile guard.
	function canTransfer(session, callDirection) {
		return canHold(session) && callDirection === "incoming";
	}

	// --- Dial-as-you-type formatting (D-3 / mobile helpers.js) --------------
	// NANP grouping for <=10 subscriber digits ("(555) 123-4567", optional
	// "1 "/"+1 " country-code prefix); non-NANP international stays +digits.
	// makeCall() dials digits only (the servers route no * / # feature codes),
	// so * # letters and @ are dropped here too: the box shows exactly the
	// number that will be dialed.
	//
	// This desktop port drops two sub-branches that are provably unreachable in
	// the mobile original: the leading "1 " prefix in the >10-digit path (cc is
	// always false there, since cc only sets after trimming 11->10 digits), and
	// the bare "+" prefix in the grouped path (hasPlus && !cc already returned
	// above). Output is byte-identical to the mobile twin.
	function formatDialAsYouType(raw) {
		const s = raw == null ? "" : String(raw);
		if (s === "") return "";
		const hasPlus = s.trim().startsWith("+");
		let d = s.replace(/\D/g, "");
		if (!d) return hasPlus ? "+" : "";
		let cc = false;
		if (d.length === 11 && d[0] === "1") {
			cc = true;
			d = d.slice(1);
		}
		// International (+, non-NANP): keep +digits without NANP grouping.
		if (hasPlus && !cc) return "+" + d;
		// More than 10 subscriber digits (and not 1+10 NANP): leave the digits.
		if (d.length > 10) return d;
		// Don't reformat until there are at least 7 digits — grouping short
		// strings (e.g. "(123)" at 3 digits) is noisy while dialing
		// extensions/short codes (mobile parity).
		let grouped;
		if (d.length < 7) grouped = d;
		else grouped = `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
		const prefix = cc ? (hasPlus ? "+1 " : "1 ") : "";
		return prefix + grouped;
	}

	// --- Audio: mic refresh (D-4 / mobile audio.js) -------------------------

	// Find the first audio RTCRtpSender on a peer connection (the live outbound
	// mic track), or null. refreshMicrophoneTrack() uses it to replaceTrack().
	// Guards a missing / getSenders-less pc, like applyMuteToggle.
	function selectAudioSender(pc) {
		if (!pc || typeof pc.getSenders !== "function") return null;
		const senders = pc.getSenders();
		for (const sender of senders) {
			if (sender.track && sender.track.kind === "audio") return sender;
		}
		return null;
	}

	// getUserMedia constraints for capturing a call's microphone: voice audio
	// with the standard WebRTC processing (echo cancellation / noise
	// suppression / AGC), no video. Matches the mobile twin. A deviceId binds
	// the capture to exactly the input chosen in Settings. It has to be
	// `exact`: as a mere preference Chromium hands back the default microphone
	// even when the requested one exists. Falling back is handled before this
	// point — a choice whose device is not attached is already the system
	// default (effectiveAudioInputId) — and an empty deviceId leaves the choice
	// to the OS.
	function micCaptureConstraints(deviceId) {
		const audio = {
			echoCancellation: true,
			noiseSuppression: true,
			autoGainControl: true,
		};
		if (typeof deviceId === "string" && deviceId) {
			audio.deviceId = { exact: deviceId };
		}
		return { audio, video: false };
	}

	// --- Theme / appearance (D-5 / mobile theme.js) -------------------------

	// Normalize an appearance preference to one of "system" | "light" | "dark";
	// any unrecognized value (including null/undefined) falls back to "system".
	// "system" leaves data-theme off so the prefers-color-scheme media query
	// follows the OS; "light"/"dark" set data-theme on <html> to override it.
	function normalizeThemePref(pref) {
		return pref === "light" || pref === "dark" ? pref : "system";
	}

	// Next device id when cycling an audio device list (the desktop analog of
	// the mobile Speaker toggle: earpiece/speaker are just two outputs).
	// Wraps around; an unknown/empty current id selects the first device.
	function nextAudioDeviceId(deviceIds, currentId) {
		if (!Array.isArray(deviceIds) || deviceIds.length === 0) {
			return currentId || "";
		}
		const idx = deviceIds.indexOf(currentId);
		return deviceIds[(idx + 1) % deviceIds.length];
	}

	// Next audio-output device id (in-call 🔊 Output button).
	function nextAudioOutputId(deviceIds, currentId) {
		return nextAudioDeviceId(deviceIds, currentId);
	}

	// Next audio-input device id (in-call 🎤 Input button). The list starts
	// with "" ("System default"), which counts as one of the stops.
	function nextAudioInputId(deviceIds, currentId) {
		return nextAudioDeviceId(deviceIds, currentId);
	}

	// The microphone a call should capture: the chosen device while it is
	// attached, otherwise "" (the system default). An unplugged choice must
	// not leave the call with no microphone.
	function effectiveAudioInputId(chosenId, devices) {
		const id = typeof chosenId === "string" ? chosenId : "";
		if (!id || !Array.isArray(devices)) return "";
		return devices.some((d) => d && d.deviceId === id) ? id : "";
	}

	// What a microphone is called in the selector and the log. Labels are
	// empty until the page has been allowed to record once, so an unnamed
	// input gets a stable positional name instead of a blank entry.
	function audioInputLabel(device, position) {
		const label =
			device && typeof device.label === "string" ? device.label : "";
		if (label) return label;
		const n = Number.isInteger(position) && position > 0 ? position : 1;
		return `Microphone ${n}`;
	}

	// --- Security / validation helpers (D-7 / mobile) -----------------------

	// Escape HTML metacharacters so untrusted values (contact names, phone
	// types/numbers) can be safely interpolated into innerHTML. Mirrors mobile
	// escapeContactHtml (11917cf: "stop address-book values executing as script").
	// & must be replaced first so the others are not double-escaped.
	function escapeHtml(s) {
		return String(s == null ? "" : s)
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;");
	}

	/**
	 * Normalize a phone number to a match key: NANP numbers collapse to their
	 * last 10 digits, so "+1 617-934-1821", "16179341821" and "6179341821"
	 * all share one key; shorter numbers key on their exact digits. Used to
	 * dedupe a contact's phone entries, which otherwise list the same number
	 * twice when one entry carries a leading 1 and another does not.
	 */
	function contactNumberKey(number) {
		const digits = String(number == null ? "" : number).replace(/\D/g, "");
		if (!digits) return "";
		if (digits.length === 11 && digits[0] === "1") return digits.slice(1);
		return digits;
	}

	// Sanitize a calling display name before it goes into SIP headers (From /
	// P-Asserted-Identity). Strips control chars, double-quote and backslash
	// (which break the quoted name-addr and allow CRLF header injection),
	// collapses whitespace, trims, and caps at 64 chars. Mirrors mobile
	// sanitizeCallingName.
	function sanitizeCallingName(raw) {
		if (!raw || typeof raw !== "string") return "";
		// eslint-disable-next-line no-control-regex
		const stripped = raw.replace(/[\u0000-\u001f\u007f"\\]/g, "");
		return stripped.replace(/\s+/g, " ").trim().slice(0, 64);
	}

	// Owning-account SIP password: any non-empty string up to 128
	// characters. The SIP server is the authority on what it accepts; the
	// bound only keeps a pasted blob out of storage and SIP headers.
	function isValidPassword(password) {
		return (
			typeof password === "string" &&
			password.length > 0 &&
			password.length <= 128
		);
	}

	// User-facing wording for a SIP password the encrypted store did not
	// take. The IPC error carries only the main process's message, so a
	// corrupt record is recognised by its wording; it never heals by itself,
	// and only Clear All Saved Data replaces it.
	function securePasswordErrorMessage(error) {
		const message = String((error && error.message) || error || "");
		if (/corrupt/i.test(message)) {
			return "VoiceTel's saved device data is damaged. Use Clear All Saved Data, then enter the password again.";
		}
		return "VoiceTel couldn't write its encrypted storage. Check that the app folder is writable, then save again.";
	}

	// In-call Dialpad button (mobile 3.8.4 parity, ported 2026-08-19): the
	// button sits in the in-call control grid and toggles the DTMF keypad. It
	// is shown only while a call is up with the call panel showing; its label
	// names the action the tap will take ("Dialpad" opens, "Hide Dialpad"
	// closes). Outside a call it is hidden and reset to "Dialpad".
	function inCallDialpadButtonState(state) {
		const inCall = !!(state && state.inCall);
		const padUp = !!(state && state.padUp);
		return {
			visible: inCall,
			label: inCall && padUp ? "Hide Dialpad" : "Dialpad",
		};
	}

	function twilioVerStat(session) {
		let raw;
		try {
			raw = session?.request?.getHeader?.("X-Twilio-VerStat");
		} catch {
			raw = "";
		}
		if (typeof raw !== "string") raw = "";
		// eslint-disable-next-line no-control-regex
		const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "");
		const value = cleaned.trim().slice(0, 96);
		if (!value) return { value: "No header", kind: "unknown" };
		const normalized = value.toLowerCase();
		// An A/B attestation anywhere, as its own token, is green (VoiceML
		// rule, ported from mobile parseVerStat); C anywhere, or any "failed"
		// content, is red; anything else is yellow.
		const hasAttestationC = /\bpassed\s*(?:\/|-|\s)\s*c(?=$|[\s/-])/i.test(
			value,
		);
		const hasAttestationA = /\bpassed\s*(?:\/|-|\s)\s*a(?=$|[\s/-])/i.test(
			value,
		);
		const hasAttestationB = /\bpassed\s*(?:\/|-|\s)\s*b(?=$|[\s/-])/i.test(
			value,
		);
		let kind = "unknown";
		if (normalized.includes("failed") || hasAttestationC) {
			kind = "failed";
		} else if (
			hasAttestationA ||
			hasAttestationB ||
			/^tn-validation-passed(?:-(?:diverted|passthrough))?$/.test(normalized)
		) {
			kind = "passed";
		}
		return { value, kind };
	}

	function resolveIncomingCaller(session, contactName) {
		const isUsable = (value) =>
			typeof value === "string" &&
			value.trim() !== "" &&
			value.trim().toLowerCase() !== "unknown";
		const parseHeaderIdentity = (raw) => {
			if (!isUsable(raw)) return { displayName: "", user: "" };
			const lt = raw.indexOf("<");
			let displayName = "";
			if (lt > 0) {
				displayName = raw.slice(0, lt).trim();
				if (
					displayName.length >= 2 &&
					displayName.startsWith('"') &&
					displayName.endsWith('"')
				) {
					displayName = displayName
						.slice(1, -1)
						.replace(/\\"/g, '"')
						.replace(/\\\\/g, "\\")
						.trim();
				}
			}
			const uriMatch = raw.match(/sips?:([^@;>\s]+)@/i);
			return {
				displayName: isUsable(displayName) ? displayName : "",
				user: uriMatch && isUsable(uriMatch[1]) ? uriMatch[1].trim() : "",
			};
		};
		const getHeader = (name) => {
			try {
				return (
					(session &&
						session.request &&
						typeof session.request.getHeader === "function" &&
						session.request.getHeader(name)) ||
					""
				);
			} catch {
				return "";
			}
		};
		const remote = (session && session.remoteIdentity) || {};
		const asserted = (session && session.assertedIdentity) || {};
		const pai = parseHeaderIdentity(getHeader("P-Asserted-Identity"));
		const rpid = parseHeaderIdentity(getHeader("Remote-Party-ID"));
		const ppi = parseHeaderIdentity(getHeader("P-Preferred-Identity"));
		const from = parseHeaderIdentity(getHeader("From"));
		const uriCandidates = [
			remote.uri && remote.uri.user,
			asserted.uri && asserted.uri.user,
			pai.user,
			rpid.user,
			ppi.user,
			from.user,
		];
		let callerUri = "Unknown";
		for (const user of uriCandidates) {
			if (isUsable(user)) {
				callerUri = user.trim();
				break;
			}
		}
		let contact = "";
		if (isUsable(callerUri) && typeof contactName === "function") {
			try {
				contact = contactName(callerUri) || "";
			} catch {
				contact = "";
			}
		}
		const nameCandidates = [
			remote.displayName,
			from.displayName,
			asserted.displayName,
			pai.displayName,
			rpid.displayName,
			ppi.displayName,
			contact,
		];
		let fallbackSameAsNumber = "";
		for (const candidate of nameCandidates) {
			if (!isUsable(candidate)) continue;
			const trimmed = candidate.trim();
			if (trimmed !== callerUri) {
				return { callerName: trimmed, callerUri };
			}
			if (!fallbackSameAsNumber) fallbackSameAsNumber = trimmed;
		}
		return { callerName: fallbackSameAsNumber || "Unknown", callerUri };
	}

	// --- ICE-loss backup hangup detection (mobile call-handler.js) ----------
	// An established call whose ICE drops is treated as a remote hangup the SIP
	// BYE never delivered. "disconnected" is transient (a Wi-Fi/cellular
	// handoff recovers within seconds), so it gets ICE_DISCONNECT_GRACE_MS to
	// come back; "failed"/"closed" are final and wait ICE_FINAL_GRACE_MS only,
	// for the SIP BYE to win. A recovery cancels a pending end, the timer checks
	// the ICE state again before ending, and the listener stays attached so a
	// later drop is caught too. Returns a stop function (call it on terminated).
	const ICE_LOST_STATES = ["disconnected", "failed", "closed"];
	const ICE_DISCONNECT_GRACE_MS = 5000;
	const ICE_FINAL_GRACE_MS = 500;

	function watchIceLoss(pc, { isLive, onLost, log }) {
		let established = false;
		let timer = null;
		const clearTimer = () => {
			clearTimeout(timer);
			timer = null;
		};
		const onChange = () => {
			const state = pc.iceConnectionState;
			log(`ICE connection state: ${state}`);
			if (state === "connected" || state === "completed") {
				established = true;
				if (timer) {
					log("ICE connection recovered - keeping the call");
					clearTimer();
				}
				return;
			}
			if (!established || !ICE_LOST_STATES.includes(state) || !isLive()) {
				return;
			}
			const wait =
				state === "disconnected" ? ICE_DISCONNECT_GRACE_MS : ICE_FINAL_GRACE_MS;
			clearTimer();
			log(
				`ICE connection ${state} - ending the call in ${wait} ms unless it recovers`,
			);
			timer = setTimeout(() => {
				timer = null;
				if (ICE_LOST_STATES.includes(pc.iceConnectionState) && isLive()) {
					onLost();
				}
			}, wait);
		};
		pc.addEventListener("iceconnectionstatechange", onChange);
		return () => {
			clearTimer();
			pc.removeEventListener("iceconnectionstatechange", onChange);
		};
	}

	return {
		watchIceLoss,
		ICE_DISCONNECT_GRACE_MS,
		inCallDialpadButtonState,
		STABLE_CONTACT_HOST,
		applyAudioCodecPolicy,
		buildTransportOptions,
		sipResponseParts,
		formatCallDuration,
		applyMuteToggle,
		runHangup,
		generateContactToken,
		nextRegisterCseq,
		noteRegisterCseq,
		isValidContactUser,
		chooseContactUser,
		resolveContactUser,
		planHoldToggle,
		resolveHoldSettle,
		applyHoldToSenders,
		normalizeTransferTarget,
		dialPlanNumber,
		buildTransferUri,
		canHold,
		canTransfer,
		formatDialAsYouType,
		selectAudioSender,
		micCaptureConstraints,
		normalizeThemePref,
		nextAudioOutputId,
		nextAudioInputId,
		effectiveAudioInputId,
		audioInputLabel,
		escapeHtml,
		contactNumberKey,
		sanitizeCallingName,
		twilioVerStat,
		resolveIncomingCaller,
		isValidPassword,
		securePasswordErrorMessage,
	};
});
