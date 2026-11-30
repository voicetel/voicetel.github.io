// Agent access, page side: runs the commands an agent sends through the MCP
// server in the main process (lib/agent-mcp-server.js, lib/agent-bridge.js).
// Ported from voiceml-phone-desktop without its messaging commands: VoiceTel
// desktop has no messaging.
//
// Each command checks that it makes sense right now (registered, a call up,
// a call ringing, a call we answered for a transfer …) and refuses with a
// plain reason when it does not, so an agent never trips the UI's alert()
// paths. It then calls the same functions the buttons call, so a call an
// agent places or answers behaves exactly like one the user did.
//
// The policy (read-only / confirm / allow-all) and the user's confirmation
// are applied in the main process before a command reaches the page; the
// arguments are checked again here because this is where they are used.
//
// UMD: a plain <script> in the page (window.AgentCommands); a CommonJS module
// under Node/Vitest (test/agent-commands.test.js).
(function (factory) {
	const api = factory();
	/* v8 ignore start */
	if (typeof module === "object" && module.exports) {
		module.exports = api;
	}
	if (typeof window !== "undefined") {
		window.AgentCommands = api;
	}
	/* v8 ignore stop */
})(function () {
	"use strict";

	// sip.js 0.15 Session.C.STATUS_CONFIRMED: the call is connected.
	const STATUS_CONFIRMED = 12;
	const MAX_DIAL_DIGITS = 32;
	const DTMF_RE = /^[0-9*#]{1,32}$/;

	function fail(message) {
		throw new Error(message);
	}

	/** Digits of a number to dial; refuses one with none or too many. */
	function dialDigits(number) {
		if (typeof number !== "string") fail("number must be a string");
		const digits = number.replace(/\D/g, "");
		if (!digits) fail("number has no digits");
		if (digits.length > MAX_DIAL_DIGITS) fail("number is too long");
		return digits;
	}

	/** A whole number 1..max, or the default when absent. */
	function readLimit(value, max, dflt) {
		if (value === undefined) return dflt;
		if (!Number.isInteger(value) || value < 1 || value > max) {
			fail(`limit must be a whole number 1–${max}`);
		}
		return value;
	}

	function readBoolean(value, name) {
		if (typeof value !== "boolean") fail(`${name} must be true or false`);
		return value;
	}

	/**
	 * What an agent sees from get_status, built from the page's live state.
	 * @param {object} s raw page state (see index.html agentState())
	 */
	function describeState(s) {
		const out = {
			registered: Boolean(s.isRegistered),
			account: s.username && s.domain ? `${s.username}@${s.domain}` : null,
			call: null,
			incoming: null,
		};
		const session = s.currentSession;
		if (session) {
			const connected = session.status === STATUS_CONFIRMED;
			out.call = {
				direction: s.direction || null,
				number: s.peerNumber || null,
				name:
					(session.remoteIdentity && session.remoteIdentity.displayName) ||
					null,
				state: connected ? "connected" : "connecting",
				startedAt: s.callStartTime
					? new Date(s.callStartTime).toISOString()
					: null,
				muted: Boolean(s.isMuted),
				onHold: Boolean(s.isOnHold),
				canHold: connected,
				canTransfer: connected && s.direction === "incoming",
			};
		}
		const ringing = s.incomingSession;
		if (ringing) {
			out.incoming = {
				number: s.incomingNumber || null,
				name:
					(ringing.remoteIdentity && ringing.remoteIdentity.displayName) ||
					null,
			};
		}
		return out;
	}

	/**
	 * The command runner.
	 * @param {object} d the page's state and actions
	 * @param {() => object} d.getState raw state for describeState()
	 * @param {(digits: string) => void} d.dial
	 * @param {() => void} d.answer
	 * @param {() => void} d.decline
	 * @param {() => void} d.hangup
	 * @param {() => void} d.toggleHold
	 * @param {() => void} d.toggleMute
	 * @param {(digit: string) => boolean} d.sendDtmf
	 * @param {(digits: string) => void} d.transfer
	 * @param {() => Promise<object[]>} d.getHistory
	 * @param {(ms: number) => Promise<void>} d.sleep
	 * @param {number} d.dtmfGapMs time between tones
	 */
	function createAgentCommands(d) {
		function state() {
			return describeState(d.getState());
		}

		function requireCall() {
			const s = state();
			if (!s.call) fail("No active call");
			return s.call;
		}

		function requireIncoming() {
			if (!state().incoming) fail("No incoming call is ringing");
		}

		function requireRegistered() {
			if (!state().registered) fail("VoiceTel is not registered");
		}

		const handlers = {
			get_status: () => state(),

			async list_call_history(a) {
				const n = readLimit(a.limit, 100, 20);
				const history = await d.getHistory();
				return history.slice(0, n).map((h) => ({
					type: h.type,
					number: h.number,
					duration: h.duration,
					at: h.timestamp,
				}));
			},

			place_call(a) {
				const digits = dialDigits(a.number);
				requireRegistered();
				const s = state();
				if (s.incoming) fail("An incoming call is ringing");
				if (s.call) fail("A call is already up");
				d.dial(digits);
				return { dialing: digits };
			},

			answer_call() {
				requireIncoming();
				if (state().call) fail("A call is already up");
				d.answer();
				return { answered: true };
			},

			decline_call() {
				requireIncoming();
				d.decline();
				return { declined: true };
			},

			hang_up() {
				requireCall();
				d.hangup();
				return { hungUp: true };
			},

			set_hold(a) {
				const on = readBoolean(a.on, "on");
				const call = requireCall();
				if (call.onHold === on) return { onHold: on, changed: false };
				if (!call.canHold) fail("The call is not connected yet");
				d.toggleHold();
				// Hold is a re-INVITE; get_status shows when it has settled.
				return { onHold: on, changed: true, pending: true };
			},

			set_mute(a) {
				const on = readBoolean(a.on, "on");
				const call = requireCall();
				if (call.muted === on) return { muted: on, changed: false };
				d.toggleMute();
				return { muted: on, changed: true };
			},

			async send_dtmf(a) {
				if (typeof a.digits !== "string" || !DTMF_RE.test(a.digits)) {
					fail("digits must be 1–32 of 0-9 * #");
				}
				requireCall();
				const digits = a.digits.split("");
				for (let i = 0; i < digits.length; i++) {
					if (i > 0) await d.sleep(d.dtmfGapMs);
					if (!d.sendDtmf(digits[i])) {
						fail(`Touch tone ${digits[i]} could not be sent`);
					}
				}
				return { sent: a.digits };
			},

			transfer_call(a) {
				const digits = dialDigits(a.number);
				const call = requireCall();
				if (!call.canTransfer) {
					fail(
						call.direction === "incoming"
							? "The call is not connected yet"
							: "Only calls you answered can be transferred",
					);
				}
				d.transfer(digits);
				return { transferringTo: digits };
			},
		};

		/**
		 * Run one command.
		 * @returns {Promise<unknown>} the result for the agent
		 */
		async function run(command, args) {
			if (!Object.prototype.hasOwnProperty.call(handlers, command)) {
				fail(`Unknown command: ${command}`);
			}
			const a = args && typeof args === "object" ? args : {};
			return handlers[command](a);
		}

		return { run, commands: Object.keys(handlers) };
	}

	const OUTCOME_TEXT = {
		ok: "done",
		denied: "refused (read-only)",
		declined: "declined by you",
		error: "failed",
	};

	/** Settings → Agent Access: one line on whether the server is up. */
	function statusLine(status) {
		if (!status) return "Unavailable";
		if (status.error) return `Not running: ${status.error}`;
		if (status.running) return `Listening on ${status.url}`;
		return status.enabled ? "Starting…" : "Off";
	}

	/** Settings → Agent Access / event log: what an agent last did. */
	function activityLine(activity) {
		const outcome = OUTCOME_TEXT[activity.outcome] || activity.outcome;
		const detail = activity.detail ? ` (${activity.detail})` : "";
		return `${activity.tool}: ${outcome}${detail}`;
	}

	/**
	 * Everything an agent needs to connect, in one object (Settings → Agent
	 * Access → Copy Client Config): the address the server listens on, its
	 * port and path, the URL, and the bearer token, each on its own; the
	 * Authorization header built from the token; and the same as an
	 * `mcpServers` entry in Claude Code's .mcp.json format. The address and
	 * port come from the server's status, so they are always the ones it is
	 * bound to.
	 */
	function clientConfig(settings) {
		const { host, port, path, url } = settings.status;
		const headers = { Authorization: `Bearer ${settings.token}` };
		return JSON.stringify(
			{
				name: "voicetel",
				transport: "streamable-http",
				host,
				port,
				path,
				url,
				token: settings.token,
				headers,
				mcpServers: {
					voicetel: { type: "http", url, headers },
				},
			},
			null,
			2,
		);
	}

	return {
		STATUS_CONFIRMED,
		dialDigits,
		describeState,
		createAgentCommands,
		statusLine,
		activityLine,
		clientConfig,
	};
});
