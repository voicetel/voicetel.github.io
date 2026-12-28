// Signup form: posts name + email to portal /signup.php and renders the
// returned credentials in a styled result panel. Mirrors the legacy
// /signup.html jQuery dialog (validation rules + endpoint + JSON shape)
// using vanilla JS and the marketing-site form pattern. Without JS the
// form submits as a plain POST; the browser will navigate to /signup.php
// and show the raw JSON response — degraded but functional.

const form = document.getElementById("signup-form");
if (form) {
	const result = document.getElementById("signup-result");
	const nameField = document.getElementById("signup-name");
	const emailField = document.getElementById("signup-email");
	const kycDialog = document.querySelector("[data-signup-dialog]");
	const kycConfirmForm = document.querySelector("[data-signup-confirm-form]");
	const kycCancelBtn = document.querySelector("[data-signup-cancel]");
	let kycAcknowledged = false;

	form.addEventListener("submit", async (event) => {
		event.preventDefault();

		// Native HTML5 constraints already covered required/minlength/pattern/email.
		// Trigger the browser's reportValidity here for a consistent UX.
		if (!form.reportValidity()) return;

		// Gate submission behind a one-time KYC acknowledgement so visitors who
		// can't complete verification don't generate dead accounts.
		if (!kycAcknowledged && kycDialog && typeof kycDialog.showModal === "function") {
			kycDialog.showModal();
			return;
		}

		await submitSignup();
	});

	if (kycConfirmForm) {
		kycConfirmForm.addEventListener("submit", (event) => {
			event.preventDefault();
			kycDialog.close("confirm");
			kycAcknowledged = true;
			// Defer the resubmit so the dialog has a chance to fully close
			// before we kick off the network request.
			setTimeout(() => form.requestSubmit(), 0);
		});
	}

	if (kycCancelBtn) {
		kycCancelBtn.addEventListener("click", () => {
			kycDialog.close("cancel");
		});
	}

	async function submitSignup() {
		const submitBtn = form.querySelector('button[type="submit"]');
		const originalLabel = submitBtn.textContent;
		submitBtn.disabled = true;
		submitBtn.textContent = "Creating account…";

		try {
			// Use FormData so the cf-turnstile-response hidden input that Turnstile
			// injects on widget completion is included alongside name/email.
			const body = new URLSearchParams(new FormData(form));

			const response = await fetch(form.action, {
				method: "POST",
				body,
				headers: { Accept: "application/json" },
			});

			if (!response.ok) {
				throw new Error(`Server responded ${response.status}`);
			}

			const data = await response.json();
			const reason = rejectionReason(data);
			if (reason) {
				const refused = new Error(reason);
				// The portal understood the request and said no: the visitor can
				// fix it, so the reason is shown on its own.
				refused.fromPortal =
					Boolean(data) &&
					(data.username === "Invalid" || data.password === "Already Exists");
				throw refused;
			}
			renderResult(data);
		} catch (error) {
			submitBtn.disabled = false;
			submitBtn.textContent = originalLabel;
			// Turnstile tokens are single-use, so a retry needs a fresh challenge.
			if ("turnstile" in window) {
				window.turnstile.reset();
			}
			showError(error.message, error.fromPortal === true);
		}
	}

	// The portal answers a rejected signup with HTTP 200 and the reason in the
	// password field; only a numeric username with a password is a new account.
	function rejectionReason(data) {
		if (!data || typeof data !== "object") {
			return "The portal returned an unexpected response.";
		}
		if (data.password === "Captcha") {
			return "The security check couldn't be verified. Please complete it again.";
		}
		if (data.password === "Email") {
			return "That email address isn't valid.";
		}
		if (data.password === "Already Exists") {
			return "An account with this email already exists. Log in to the portal to continue, or use Forgot Password there.";
		}
		// Any other refusal carries its reason as a sentence, for example that
		// disposable mailboxes are not accepted.
		if (
			data.username === "Invalid" &&
			typeof data.password === "string" &&
			data.password.length > 12
		) {
			return data.password;
		}
		const created =
			typeof data.username === "number" && typeof data.password === "string" && data.password;
		return created ? "" : "The portal returned an unexpected response.";
	}

	function renderResult(data) {
		const dl = result.querySelector(".signup-credentials");
		dl.innerHTML = "";
		const fields = [
			["Name", nameField.value.trim()],
			["Email", emailField.value.trim()],
		];
		if (data.username) fields.push(["Username", data.username]);
		if (data.password) fields.push(["Password", data.password]);
		for (const [label, value] of fields) {
			const dt = document.createElement("dt");
			dt.textContent = label;
			const dd = document.createElement("dd");
			dd.textContent = value;
			dl.appendChild(dt);
			dl.appendChild(dd);
		}
		// The account exists either way. If the verification link could not be
		// emailed, say so and say what to do, instead of "check your email".
		const sent = data.email_sent !== false;
		for (const el of result.querySelectorAll("[data-signup-sent]")) el.hidden = !sent;
		for (const el of result.querySelectorAll("[data-signup-notsent]")) el.hidden = sent;
		const why = result.querySelector("[data-signup-problem]");
		if (why) why.textContent = data.email_problem ? ` (${data.email_problem})` : "";
		result.classList.toggle("alert-success", sent);
		result.classList.toggle("alert-warning", !sent);
		form.hidden = true;
		result.hidden = false;
		result.scrollIntoView({ behavior: "smooth", block: "center" });
	}

	function showError(reason, fromPortal) {
		let err = form.querySelector(".form-error");
		if (!err) {
			err = document.createElement("p");
			err.className = "form-error";
			err.setAttribute("role", "alert");
			form.insertBefore(err, form.firstChild);
		}
		err.replaceChildren();
		if (fromPortal) {
			err.appendChild(document.createTextNode(reason));
			return;
		}
		err.appendChild(
			document.createTextNode("We couldn't complete signup right now. Please try again or ")
		);
		const link = document.createElement("a");
		link.href = form.dataset.fallbackUrl;
		link.textContent = "try here";
		err.appendChild(link);
		err.appendChild(document.createTextNode(`. (${reason})`));
	}
}
