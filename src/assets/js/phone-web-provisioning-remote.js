// Messages-compatible remote device state and SIP registration coordination.
// The main process owns credentials and token collection; this controller only
// consumes sanitized state and owns renderer timers/teardown policy.
(function (factory) {
	const api = factory();
	/* v8 ignore start -- one environment branch is unreachable per runtime */
	if (typeof module === "object" && module.exports) module.exports = api;
	if (typeof window !== "undefined") window.ProvisioningRemote = api;
	/* v8 ignore stop */
})(function () {
	"use strict";

	// Mobile parity: one foreground cadence for every polled state (a paused
	// device is re-checked as often as an Active one), and failed checks back
	// off from five seconds, doubling up to five minutes.
	const ACTIVE_POLL_MS = 60000;
	const SUSPENDED_POLL_MS = ACTIVE_POLL_MS;
	const FAILURE_BACKOFF_MS = 5000;
	const MAX_BACKOFF_MS = 300000;
	const PAUSED_STATES = ["device_suspended", "number_unavailable"];
	const STATES = new Set([
		"checking",
		"active",
		"device_suspended",
		"number_unavailable",
		"reverify_required",
		"revoked",
		"none",
		"error",
	]);

	const LABELS = {
		none: "Not set up",
		checking: "Checking connection",
		pending: "Waiting for approval",
		active: "Connected / Active",
		device_suspended: "Paused",
		number_unavailable: "Number unavailable",
		reverify_required: "Verification needed",
		revoked: "No longer connected",
	};

	function validResult(result) {
		return result &&
			STATES.has(result.state) &&
			(result.number === null ||
				result.number === undefined ||
				typeof result.number === "string")
			? result
			: { state: "error", reason: "server", number: null, retryAfterMs: 0 };
	}

	class DeviceStateController {
		constructor(options) {
			this.options = options;
			this.state = "none";
			this.number = null;
			this.provisionedUsername = null;
			this.resumeIntent = false;
			this.suppressNextActivation = false;
			this.timer = null;
			this.inFlight = null;
			this.generation = 0;
			this.stopped = true;
			this.failures = 0;
			this.retryAfterMs = 0;
			this.deferredCleanup = null;
			this.enrollmentReturnState = "none";
			this.replacing = false;
			this.lastCheckAt = null;
			// While a failed check or a Retry-After is backing off, the time
			// the next check is due; null when checks run at the normal cadence.
			this.backoffUntil = null;
			const clock = options.now || Date.now;
			this.now = () => clock();
			// Never store the browser's timer functions as methods: calling
			// window.setTimeout with this controller as the receiver throws
			// "Illegal invocation" in Chromium (Node does not check, so only
			// the packaged app failed). Call them as plain functions.
			const setTimer = options.setTimeout || globalThis.setTimeout;
			const clearTimer = options.clearTimeout || globalThis.clearTimeout;
			this.setTimeout = (callback, delay) => setTimer(callback, delay);
			this.clearTimeout = (handle) => clearTimer(handle);
			this.onChange = options.onChange || function () {};
		}

		_emit(patch = {}) {
			this.onChange({
				state: this.state,
				message: LABELS[this.state] || LABELS.none,
				number: this.number,
				retryAfterMs: this.retryAfterMs,
				// True while an existing device is being re-verified: the
				// panel keeps Disconnect available, as on mobile.
				replacing: this.state === "pending" && this.replacing,
				...patch,
			});
		}

		_clearTimer() {
			if (this.timer) this.clearTimeout(this.timer);
			this.timer = null;
		}

		_stop() {
			this.generation += 1;
			this.stopped = true;
			this._clearTimer();
			this.inFlight = null;
		}

		async restore() {
			const generation = ++this.generation;
			this.stopped = false;
			try {
				const restored = await this.options.restoreDevice();
				if (generation !== this.generation) return false;
				if (restored?.state === "restored" && restored.sip) {
					this.provisionedUsername = restored.sip.username;
					this.number = restored.number;
					// Start from the last portal state persisted in the encrypted
					// record. "checking" gates a first-ever check; a last-known
					// Active device remains usable through a management-API outage.
					this.state = STATES.has(restored.remoteState)
						? restored.remoteState
						: "checking";
					this.resumeIntent =
						this.state === "active" &&
						!!(
							this.options.isRegistered() || this.options.registrationDesired()
						);
					this.options.restoreSip(restored.sip, restored.number);
					this._emit();
				} else {
					this.state = "none";
					this.number = null;
					this._emit();
				}
				return true;
			} catch (error) {
				if (generation !== this.generation) return false;
				console.warn("Device restore failed:", error?.message);
				this._emit({
					state: this.state,
					message: "Saved device data could not be read.",
				});
				return false;
			}
		}

		async start() {
			this._stop();
			this.stopped = false;
			if (!(await this.restore())) return false;
			await this.refresh();
			return true;
		}

		beginEnrollment() {
			// Remember where to return if this enrollment is cancelled, and
			// whether a provisioned device is being replaced. Messages parity:
			// any device-present state is a re-verification.
			if (this.state !== "pending") {
				this.enrollmentReturnState = ["none", "pending"].includes(this.state)
					? "none"
					: this.state;
			}
			// A revoked device is gone: verifying again is a first enrollment
			// (mobile drops the identity on revocation).
			const replacing =
				!["none", "revoked"].includes(this.enrollmentReturnState) &&
				!!this.provisionedUsername;
			this.replacing = replacing;
			this._stop();
			this.stopped = false;
			this.state = "pending";
			// Messages parity: a re-verification remembers the registration it
			// interrupted; an approval that returns Active restores it. A
			// first-ever enrollment never auto-registers.
			this.resumeIntent =
				replacing && (this.resumeIntent || this._registrationWanted());
			this.suppressNextActivation = !replacing;
			this._emit();
		}

		completeEnrollment(result) {
			const valid = validResult(result);
			// The approved account is now this device's provisioned account.
			// Without this, a device enrolled in this session is not matched
			// until the next launch: a pause, revocation or Disconnect would
			// leave its registration and credentials in place.
			if (valid.number && !["none", "revoked"].includes(valid.state)) {
				this.provisionedUsername = valid.number;
			}
			this.replacing = false;
			// Approval is saved; until the first token confirms Active the
			// device is "Checking connection", never "Waiting for approval".
			if (this.state === "pending") this.state = "checking";
			return this._apply(valid, this.generation);
		}

		cancelEnrollment() {
			this._stop();
			this.state = this.enrollmentReturnState;
			this._emit();
			// Cancelling a replacement attempt must not orphan the device:
			// resume its periodic remote-state checks unless the state itself
			// stops them (re-verify required waits for verification, revoked
			// and none have nothing to poll).
			if (!["reverify_required", "revoked", "none"].includes(this.state)) {
				this.stopped = false;
				this._schedule();
			}
		}

		// minAgeMs lets noisy triggers (window focus) skip a check that would
		// repeat one made moments ago; every check is a server round trip.
		// Such a trigger also waits out a failure backoff or Retry-After: the
		// scheduled retry runs the check when it is due.
		refresh({ minAgeMs = 0 } = {}) {
			if (
				this.stopped ||
				["reverify_required", "revoked", "pending"].includes(this.state)
			) {
				return Promise.resolve(false);
			}
			if (this.inFlight) return this.inFlight;
			if (
				minAgeMs > 0 &&
				((this.lastCheckAt !== null &&
					this.now() - this.lastCheckAt < minAgeMs) ||
					(this.backoffUntil !== null && this.now() < this.backoffUntil))
			) {
				return Promise.resolve(false);
			}
			this.lastCheckAt = this.now();
			const generation = this.generation;
			const operation = (async () => {
				try {
					const result = validResult(await this.options.checkDevice());
					if (generation !== this.generation || this.stopped) return false;
					await this._apply(result, generation);
					return true;
				} catch (error) {
					if (generation !== this.generation || this.stopped) return false;
					this.failures += 1;
					console.debug("Device check failed:", error?.message);
					this._emit({
						message: `${LABELS[this.state] || LABELS.none} — check failed; retrying`,
					});
					this._schedule();
					return false;
				}
			})();
			this.inFlight = operation;
			operation.finally(() => {
				if (this.inFlight === operation) this.inFlight = null;
			});
			return operation;
		}

		async _apply(result, generation) {
			this.retryAfterMs = Number.isFinite(result.retryAfterMs)
				? Math.max(0, Math.min(MAX_BACKOFF_MS, result.retryAfterMs))
				: 0;
			if (result.number) this.number = result.number;
			if (result.state === "error") {
				this.failures += 1;
				this._emit({
					message: `${LABELS[this.state] || LABELS.none} — check failed; retrying`,
				});
				this._schedule();
				return;
			}
			this.failures = 0;
			const previous = this.state;
			this.state =
				result.state === "device_suspended" ? "device_suspended" : result.state;
			this._emit();

			if (this.state === "none") {
				this.provisionedUsername = null;
				this.resumeIntent = false;
				this._schedule();
				return;
			}
			if (this.state === "active") {
				if (
					["device_suspended", "number_unavailable"].includes(previous) ||
					(this.resumeIntent && !this.suppressNextActivation)
				) {
					await this._resumeIfDesired(generation);
				}
				this.suppressNextActivation = false;
				this._schedule();
				return;
			}
			if (PAUSED_STATES.includes(this.state)) {
				this._rememberResumeIntent();
				await this._suspendTransport(generation);
				this._schedule();
				return;
			}
			if (this.state === "reverify_required") {
				this._stop();
				this._rememberResumeIntent();
				this._emit();
				if (this.options.onReverify) this.options.onReverify(this.number);
				// Messages parity: re-verification gates the matching SIP
				// registration, not just new registrations. The transport is
				// torn down (deferred during a live call via callEnded()).
				await this._suspendTransport(generation);
				return;
			}
			if (this.state === "revoked") {
				this._stop();
				// The enrolled number goes with the device, so verifying again
				// is a fresh enrollment that may use any number.
				this.number = null;
				this._emit();
				await this._removeProvisioned(this.generation, false);
			}
		}

		_registrationWanted() {
			return !!(
				this.options.isRegistered() ||
				this.options.registrationDesired() ||
				(typeof this.options.registerOnStartup === "function" &&
					this.options.registerOnStartup())
			);
		}

		// Mobile parity (setDeviceState): when the portal pauses the device or
		// asks for re-verification, remember that the account was, or was meant
		// to be, registered so it comes back by itself afterwards.
		_rememberResumeIntent() {
			if (this._matching() && this._registrationWanted()) {
				this.resumeIntent = true;
			}
		}

		_matching(username) {
			if (!this.provisionedUsername) return false;
			if (username) return username === this.provisionedUsername;
			return [
				this.options.currentUsername(),
				this.options.registeredUsername(),
			].includes(this.provisionedUsername);
		}

		canUseAccount(username) {
			return !this._matching(username) || this.state === "active";
		}

		async _suspendTransport(generation) {
			if (!this._matching() || this.options.isCallBusy()) return;
			if (this.options.isRegistered() || this.options.hasTransport()) {
				await this.options.unregister(true);
			}
			if (generation !== this.generation) return;
		}

		async _resumeIfDesired(generation) {
			if (
				!this.resumeIntent ||
				this.suppressNextActivation ||
				!this._matching() ||
				this.options.isCallBusy() ||
				this.options.isRegistered()
			) {
				return;
			}
			await this.options.register();
			if (generation !== this.generation) return;
		}

		async _removeProvisioned(generation, disconnected) {
			if (this.options.isCallBusy()) {
				this.deferredCleanup = disconnected ? "disconnect" : "revoked";
				return;
			}
			this.deferredCleanup = null;
			if (
				this._matching() &&
				(this.options.isRegistered() || this.options.hasTransport())
			) {
				await this.options.unregister();
			}
			if (generation !== this.generation) return;
			await this.options.clearProvisionedAccount(this.provisionedUsername);
			if (generation !== this.generation) return;
			this.provisionedUsername = null;
			this.resumeIntent = false;
			if (disconnected) {
				this.state = "none";
				this.number = null;
				this._emit();
			}
		}

		async callEnded() {
			if (this.options.isCallBusy()) return false;
			const generation = this.generation;
			if (
				[
					"device_suspended",
					"number_unavailable",
					"reverify_required",
				].includes(this.state)
			) {
				await this._suspendTransport(generation);
			} else if (this.state === "revoked" || this.deferredCleanup) {
				await this._removeProvisioned(
					generation,
					this.deferredCleanup === "disconnect",
				);
			} else if (this.state === "active") {
				await this._resumeIfDesired(generation);
			}
			return true;
		}

		manualUnregister() {
			this.resumeIntent = false;
			this.suppressNextActivation = false;
		}

		noteRegistered(username) {
			if (this._matching(username)) this.resumeIntent = true;
		}

		_schedule() {
			this._clearTimer();
			if (
				this.stopped ||
				["reverify_required", "revoked", "none"].includes(this.state)
			) {
				return;
			}
			const generation = this.generation;
			const backoff = this.failures
				? Math.min(
						MAX_BACKOFF_MS,
						FAILURE_BACKOFF_MS * 2 ** Math.min(this.failures - 1, 6),
					)
				: ACTIVE_POLL_MS;
			const delay = Math.max(this.retryAfterMs, backoff);
			this.backoffUntil =
				this.failures || this.retryAfterMs ? this.now() + delay : null;
			this.timer = this.setTimeout(() => {
				this.timer = null;
				if (generation !== this.generation || this.stopped) return;
				this.refresh();
			}, delay);
		}

		async disconnect() {
			this._stop();
			const generation = this.generation;
			try {
				await this.options.selfRevoke();
			} catch {}
			if (generation !== this.generation) return false;
			this.replacing = false;
			await this._removeProvisioned(generation, true);
			this.state = "none";
			this.number = null;
			this._emit();
			return true;
		}

		async clearAll() {
			this._stop();
			this.state = "none";
			this.number = null;
			this.provisionedUsername = null;
			this.resumeIntent = false;
			this.replacing = false;
			this._emit();
			// A failed wipe of the secure record or key reaches the caller
			// (Clear All Saved Data reports it); checks stay stopped either way.
			await this.options.clearDevice();
			return true;
		}

		reset() {
			this._stop();
		}
	}

	return {
		ACTIVE_POLL_MS,
		SUSPENDED_POLL_MS,
		FAILURE_BACKOFF_MS,
		MAX_BACKOFF_MS,
		LABELS,
		DeviceStateController,
	};
});
