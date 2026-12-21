#!/usr/bin/env python3
"""Convert callBroadcast.yml to vendor/api-specs/voiceml.json with VoiceTel
branding, single voiceml.voicetel.com server, and tag groups so the Redoc
render gets a sensible sidebar instead of a flat path list.

Source (first arg, optional):
- a callBroadcast checkout directory (default: the sibling `../callBroadcast`):
  the spec is read from its committed HEAD, so unreleased working-copy edits
  never reach the public reference;
- a YAML file, e.g. a download of https://voiceml.voicetel.com/openapi.yml. A
  file tracked by git is refused while it has uncommitted changes.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CHECKOUT = ROOT.parent / "callBroadcast"
SPEC_IN_CHECKOUT = "internal/httpapi/openapi/callbroadcast.yml"
OUT = ROOT / "vendor" / "api-specs" / "voiceml.json"


def git(cwd, *args):
	return subprocess.run(["git", "-C", str(cwd), *args], capture_output=True, text=True)


def read_source(arg):
	"""Return (yaml_text, description) for the requested source."""
	path = Path(arg) if arg else DEFAULT_CHECKOUT
	if not path.exists():
		sys.exit(f"{path} not found; pass a callBroadcast checkout or a spec file")
	if path.is_dir():
		shown = git(path, "show", f"HEAD:{SPEC_IN_CHECKOUT}")
		if shown.returncode != 0:
			sys.exit(f"cannot read HEAD:{SPEC_IN_CHECKOUT} in {path}: {shown.stderr.strip()}")
		return shown.stdout, f"{path} @ HEAD"
	tracked = git(path.parent, "ls-files", "--error-unmatch", path.name).returncode == 0
	if tracked and git(path.parent, "diff", "--quiet", "HEAD", "--", path.name).returncode != 0:
		sys.exit(
			f"{path} has uncommitted changes. Pass the checkout directory to build "
			"from its committed HEAD, or a downloaded copy of the published spec."
		)
	return path.read_text(), str(path)


SID_LITERAL = re.compile(r"\b(AC|CA|CF|SK|SR|MZ|RT|RE|MM|SM|IM|MG|HX|PN|TR|US|RM|TJ|HR)[0-9a-f]{32}\b")


def rewrite_branding(value):
	"""Recursively rewrite callBroadcast / east-1 references in any string
	node. Also masks Twilio-shaped SID example literals so GitHub's secret
	scanner doesn't flag them as real credentials — the regex matches a
	2-letter prefix followed by exactly 32 hex chars (the canonical Twilio
	SID format) and replaces the hex tail with 32 x's. Schema patterns like
	`^AC[0-9a-f]{32}$` aren't matched (the `^` and `$` block the word
	boundary), so format documentation stays intact."""
	if isinstance(value, str):
		# Trademark: callBroadcast → VoiceML (preserve case neighbouring text)
		value = re.sub(r"callBroadcast", "VoiceML", value)
		value = re.sub(r"callbroadcast", "voiceml", value)
		# Single canonical host
		value = value.replace("east-1.us.voiceml.voicetel.com", "voiceml.voicetel.com")
		# Upstream substitutes the base URL at request time. For static rendering
		# we want the canonical public host baked in.
		value = value.replace("__VOICEML_BASE_URL__", "https://voiceml.voicetel.com")
		# License URL pointed at an internal repo; redirect to the public legal page
		value = re.sub(
			r"https?://github\.com/voicetel/[A-Za-z0-9_-]+/blob/[^/]+/LICENSE",
			"https://voicetel.com/legal/",
			value,
		)
		# Mask SID example literals
		value = SID_LITERAL.sub(lambda m: m.group(1) + "x" * 32, value)
		# Internal implementation details leaked by upstream prose: the event-log
		# store, Go handler/function names, cross-references to them, and
		# issue-tracker numbers. None of it means anything to a customer reading
		# the reference. Stripped BEFORE the TwiML rewrite below so identifiers
		# like `recordTwiMLNotification` are removed intact rather than mangled.
		value = re.sub(r"\bReal\s+eventlog-backed resource\b", "Populated from the call event log", value)
		value = re.sub(r"\s*\(`record[A-Za-z]+`\)", "", value)
		value = re.sub(r",\s*recorded by\s*(`[A-Za-z.]+`|[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*)", "", value)
		value = re.sub(r"\s*\(\s*see\s+[a-z][A-Za-z0-9]*\.[a-zA-Z0-9]+\s*\)", "", value)
		value = re.sub(r"\s*\(#[0-9]+(?:[,/]\s*#[0-9]+)*\)", "", value)
		value = re.sub(r",\s*#[0-9]+(?=\))", "", value)
		# Trademark: TwiML must not ship on the public site (CLAUDE.md §3). Wire field
		# names such as Twiml are dict keys and are not walked as values here, so
		# rewriting the value-side spelling is safe (request/response field name
		# survives unchanged).
		value = re.sub(r"TwiML's", "voice markup's", value)
		value = re.sub(r"TwiML", "voice markup", value)
		value = re.sub(r"\bTwiml=<inline>", "inline voice-markup body", value)
		value = re.sub(r"`Twiml`", "the inline voice-markup body", value)
		value = re.sub(r"\bTwiml\b", "inline voice markup", value)
		# "parity" implies wire-for-wire equivalence, which the customer-facing
		# language rules avoid; upstream uses it for "accepted for compatibility".
		value = re.sub(r"\bparity\b", "compatibility", value)
		# Engine vendor names: FreeSWITCH (and the `Fs` shorthand in BYO STT
		# descriptions) is an implementation detail that should not surface on the
		# public reference. Field names like `SttFsVendor` are dict keys and not
		# touched.
		value = re.sub(r"\bFreeSWITCH\b", "media-engine", value)
		# PCI / PCI-DSS references must not appear on the public site — they imply
		# a compliance posture we do not certify externally. Strip leading PCI from
		# upstream phrases like "PCI Pay session" so they render as "Pay session".
		value = re.sub(r"\s*\(PCI[- ]DSS[^)]*\)", "", value)
		value = re.sub(r"\bPCI[- ]DSS\b", "", value)
		value = re.sub(r"\bPCI Pay\b", "Pay", value)
		value = re.sub(r"\bPCI\b", "", value)
		# Payment-runtime internals (vendor names, internal flag/column names) are
		# also not public. Replace the specific "Account is not pay_enabled or has
		# no stripe_secret_key" 403 description shape with a customer-friendly
		# equivalent; remaining bare tokens get stripped after.
		value = re.sub(
			r"Account is not pay_enabled or has no stripe_secret_key\.?",
			"Account is not enabled for card capture. Contact support to turn it on.",
			value,
		)
		value = re.sub(r"\bstripe_secret_key\b", "card capture credentials", value)
		value = re.sub(r"\bpay_enabled\b", "card capture enabled", value)
		value = re.sub(r"\bStripe\b", "the card-capture provider", value)
		value = re.sub(r" {2,}", " ", value)
		return value
	if isinstance(value, dict):
		return {k: rewrite_branding(v) for k, v in value.items()}
	if isinstance(value, list):
		return [rewrite_branding(v) for v in value]
	return value


def apply_runtime_track_overrides(spec):
	"""Keep public Track descriptions aligned with executable behavior.

	The upstream specification uses one generic description for several REST
	surfaces. The runtime applies Track for Streams and Transcriptions, while
	SIPREC does not consume it. Defaults also differ between those surfaces.
	"""
	overrides = {
		"/2010-04-01/Accounts/{AccountSid}/Calls/{CallSid}/Streams.json": {
			"description": "Applied: defaults to `inbound_track`; `both_tracks` arrives as separate media messages per track (never mixed); `outbound_track` carries outbound audio only.",
			"default": "inbound_track",
		},
		"/2010-04-01/Accounts/{AccountSid}/Calls/{CallSid}/Transcriptions.json": {
			"description": "Applied: defaults to `both_tracks`; `inbound_track` and `outbound_track` select the corresponding audio channels.",
			"default": "both_tracks",
		},
		"/2010-04-01/Accounts/{AccountSid}/Calls/{CallSid}/Siprec.json": {
			"description": "Accepted for SDK compatibility; not validated and not applied for SIPREC.",
		},
	}
	for path, values in overrides.items():
		operation = spec.get("paths", {}).get(path, {}).get("post", {})
		track = (
			operation.get("requestBody", {})
			.get("content", {})
			.get("application/x-www-form-urlencoded", {})
			.get("schema", {})
			.get("properties", {})
			.get("Track")
		)
		if isinstance(track, dict):
			track.update(values)
	return spec


# Tag rules: applied in order, first match wins. Patterns match the path
# template (with the AccountSid prefix stripped for readability).
TAG_RULES = [
	# /2010-04-01/Accounts/{Sid}/Calls — voice + sub-resources
	(re.compile(r"^/Calls/\{[^}]+\}/Recordings"), "Calls / Recordings"),
	(re.compile(r"^/Calls/\{[^}]+\}/Streams"), "Calls / Streams"),
	(re.compile(r"^/Calls/\{[^}]+\}/Siprec"), "Calls / Siprec"),
	(re.compile(r"^/Calls/\{[^}]+\}/Transcriptions"), "Calls / Transcriptions"),
	(re.compile(r"^/Calls/\{[^}]+\}/Events"), "Calls / Events"),
	(re.compile(r"^/Calls/\{[^}]+\}/Notifications"), "Calls / Notifications"),
	(re.compile(r"^/Calls/\{[^}]+\}/Payments"), "Calls / Payments"),
	(re.compile(r"^/Calls/\{[^}]+\}/UserDefinedMessageSubscriptions"), "Calls / UserDefinedMessages"),
	(re.compile(r"^/Calls/\{[^}]+\}/UserDefinedMessages"), "Calls / UserDefinedMessages"),
	(re.compile(r"^/Calls"), "Calls"),
	# /2010-04-01/Accounts/{Sid}/Conferences
	(re.compile(r"^/Conferences/\{[^}]+\}/Participants"), "Conferences / Participants"),
	(re.compile(r"^/Conferences/\{[^}]+\}/Recordings"), "Conferences / Recordings"),
	(re.compile(r"^/Conferences"), "Conferences"),
	# /2010-04-01/Accounts/{Sid}/Queues
	(re.compile(r"^/Queues/\{[^}]+\}/Members"), "Queues / Members"),
	(re.compile(r"^/Queues"), "Queues"),
	# /2010-04-01/Accounts/{Sid}/...
	(re.compile(r"^/Applications"), "Applications"),
	(re.compile(r"^/Keys"), "Account / Keys"),
	(re.compile(r"^/RotateKey"), "Account / RotateKey"),
	(re.compile(r"^/IncomingPhoneNumbers"), "IncomingPhoneNumbers"),
	(re.compile(r"^/OutgoingCallerIds"), "Account / OutgoingCallerIds"),
	(re.compile(r"^/Messages/\{[^}]+\}/Media"), "Messages / Media"),
	(re.compile(r"^/Messages"), "Messages"),
	(re.compile(r"^/Notifications"), "Notifications"),
	(re.compile(r"^/Recordings/\{[^}]+\}/Transcriptions"), "Recordings / Transcriptions"),
	(re.compile(r"^/Recordings"), "Recordings"),
	(re.compile(r"^/Transcriptions"), "Account / Transcriptions"),
	(re.compile(r"^/Balance"), "Account / Balance"),
	(re.compile(r"^/Exports"), "Account / Exports"),
	(re.compile(r"^/Usage/Records"), "Account / Usage Records"),
	# /2010-04-01/Accounts/{Sid}/SIP
	(re.compile(r"^/SIP/Domains/\{[^}]+\}/Auth/Calls/CredentialListMappings"), "SIP / Auth / Calls / CredentialListMappings"),
	(re.compile(r"^/SIP/Domains/\{[^}]+\}/Auth/Calls/IpAccessControlListMappings"), "SIP / Auth / Calls / IpAccessControlListMappings"),
	(re.compile(r"^/SIP/Domains/\{[^}]+\}/Auth/Registrations/CredentialListMappings"), "SIP / Auth / Registrations / CredentialListMappings"),
	(re.compile(r"^/SIP/Domains/\{[^}]+\}/CredentialListMappings"), "SIP / Domains / CredentialListMappings"),
	(re.compile(r"^/SIP/Domains/\{[^}]+\}/IpAccessControlListMappings"), "SIP / Domains / IpAccessControlListMappings"),
	(re.compile(r"^/SIP/Domains/\{[^}]+\}/Recording"), "SIP / Domains / Recording"),
	(re.compile(r"^/SIP/Domains"), "SIP / Domains"),
	(re.compile(r"^/SIP/CredentialLists/\{[^}]+\}/Credentials"), "SIP / CredentialLists / Credentials"),
	(re.compile(r"^/SIP/CredentialLists"), "SIP / CredentialLists"),
	(re.compile(r"^/SIP/IpAccessControlLists/\{[^}]+\}/IpAddresses"), "SIP / IpAccessControlLists / IpAddresses"),
	(re.compile(r"^/SIP/IpAccessControlLists"), "SIP / IpAccessControlLists"),
	(re.compile(r"^/SIP/Registrations"), "SIP / Registrations"),
]

# Full-path rules: applied against the whole path (no AccountSid strip). Used
# for endpoints OUTSIDE the /2010-04-01/Accounts/{AccountSid}/ namespace.
FULL_PATH_RULES = [
	# Account self
	(re.compile(r"^/2010-04-01/Accounts/\{[^}]+\}\.json$"), "Account"),
	# Pricing v1 / v2 (checked before /v2/PhoneNumbers below)
	(re.compile(r"^/v1/Voice/"), "Pricing / Voice v1"),
	(re.compile(r"^/v1/Messaging/"), "Pricing / Messaging v1"),
	(re.compile(r"^/v1/PhoneNumbers/"), "Pricing / PhoneNumbers v1"),
	(re.compile(r"^/v2/Voice/"), "Pricing / Voice v2"),
	(re.compile(r"^/v2/Trunking/"), "Pricing / Trunking v2"),
	(re.compile(r"^/v1/Alerts"), "Monitor / Alerts"),
	(re.compile(r"^/v1/DialingPermissions"), "Voice trunking / DialingPermissions"),
	# v2 — Inbound Processing Region per resource
	(re.compile(r"^/v2/SipDomains"), "SIP / Domains / InboundProcessingRegion"),
	(re.compile(r"^/v2/PhoneNumbers"), "Numbers / InboundProcessingRegion"),
	# v1 — voice trunking extensions
	(re.compile(r"^/v1/IpRecords"), "Voice trunking / IpRecords"),
	(re.compile(r"^/v1/SourceIpMappings"), "Voice trunking / SourceIpMappings"),
	(re.compile(r"^/v1/ByocTrunks"), "Voice trunking / ByocTrunks"),
	(re.compile(r"^/v1/ConnectionPolicies"), "Voice trunking / ConnectionPolicies"),
	(re.compile(r"^/v1/Settings"), "Voice trunking / DialingPermissions"),
	# v1 — AI Assistants subsystem (check BEFORE Conversations so /Assistants/* doesn't fall through)
	(re.compile(r"^/v1/Assistants/\{[^}]+\}/Tools"), "AI Assistants / Tools"),
	(re.compile(r"^/v1/Assistants/\{[^}]+\}/Knowledge"), "AI Assistants / Knowledge"),
	(re.compile(r"^/v1/Assistants/\{[^}]+\}/Feedbacks"), "AI Assistants / Feedback"),
	(re.compile(r"^/v1/Assistants/\{[^}]+\}/Messages"), "AI Assistants"),
	(re.compile(r"^/v1/Assistants"), "AI Assistants"),
	(re.compile(r"^/v1/Tools"), "AI Assistants / Tools"),
	(re.compile(r"^/v1/Knowledge"), "AI Assistants / Knowledge"),
	(re.compile(r"^/v1/Sessions"), "AI Assistants / Sessions"),
	(re.compile(r"^/v1/Policies"), "AI Assistants / Policies"),
	# v1 — Conversations subsystem (Twilio v1 surface)
	# Service-scoped variants first so they don't fall into the unscoped buckets.
	(re.compile(r"^/v1/Services/\{[^}]+\}/Conversations/\{[^}]+\}/Messages"), "Conversations / Services"),
	(re.compile(r"^/v1/Services/\{[^}]+\}/Conversations/\{[^}]+\}/Participants"), "Conversations / Services"),
	(re.compile(r"^/v1/Services/\{[^}]+\}/Conversations/\{[^}]+\}/Webhooks"), "Conversations / Services"),
	(re.compile(r"^/v1/Services/\{[^}]+\}/Conversations"), "Conversations / Services"),
	(re.compile(r"^/v1/Services/\{[^}]+\}/Roles"), "Conversations / Services"),
	(re.compile(r"^/v1/Services/\{[^}]+\}/Users"), "Conversations / Services"),
	(re.compile(r"^/v1/Services/\{[^}]+\}/Bindings"), "Conversations / Services"),
	(re.compile(r"^/v1/Services/\{[^}]+\}/Configuration"), "Conversations / Services"),
	(re.compile(r"^/v1/Services/\{[^}]+\}/ConversationWithParticipants"), "Conversations / Services"),
	(re.compile(r"^/v1/Services/\{[^}]+\}/ParticipantConversations"), "Conversations / Services"),
	(re.compile(r"^/v1/Services"), "Conversations / Services"),
	# Unscoped Conversations
	(re.compile(r"^/v1/Conversations/\{[^}]+\}/Messages/\{[^}]+\}/Receipts"), "Conversations / Messages"),
	(re.compile(r"^/v1/Conversations/\{[^}]+\}/Messages"), "Conversations / Messages"),
	(re.compile(r"^/v1/Conversations/\{[^}]+\}/Participants"), "Conversations / Participants"),
	(re.compile(r"^/v1/Conversations/\{[^}]+\}/Webhooks"), "Conversations / Webhooks"),
	(re.compile(r"^/v1/Conversations"), "Conversations"),
	(re.compile(r"^/v1/ConversationWithParticipants"), "Conversations"),
	(re.compile(r"^/v1/ParticipantConversations"), "Conversations / Participants"),
	(re.compile(r"^/v1/Roles"), "Conversations / Roles"),
	(re.compile(r"^/v1/Users"), "Conversations / Users"),
	(re.compile(r"^/v1/Credentials"), "Conversations / Credentials"),
	(re.compile(r"^/v1/Configuration"), "Conversations / Configuration"),
]

# Paths NOT under /AccountSid/ — diagnostics / service introspection.
DIAG_PATHS = {"/health", "/openapi.yaml", "/openapi.yml", "/openapi.json"}

# x-tagGroups for Redoc's left-rail grouping. Order matters — controls reading
# order of the rendered docs.
TAG_GROUPS = [
	{"name": "Voice — calls", "tags": ["Calls", "Calls / Recordings", "Calls / Streams", "Calls / Siprec", "Calls / Transcriptions"]},
	{"name": "Voice — call telemetry", "tags": ["Calls / Events", "Calls / Notifications", "Calls / Payments", "Calls / UserDefinedMessages"]},
	{"name": "Conferences", "tags": ["Conferences", "Conferences / Participants", "Conferences / Recordings"]},
	{"name": "Queues", "tags": ["Queues", "Queues / Members"]},
	{"name": "Applications", "tags": ["Applications"]},
	{"name": "Numbers", "tags": ["IncomingPhoneNumbers", "Numbers / InboundProcessingRegion"]},
	{"name": "Messaging", "tags": ["Messages", "Messages / Media", "Messaging Services"]},
	{"name": "Account", "tags": [
		"Account",
		"Account / Balance",
		"Account / OutgoingCallerIds",
		"Account / Transcriptions",
		"Account / Exports",
		"Account / Usage Records",
		"Account / Keys",
		"Account / RotateKey",
	]},
	{"name": "Pricing", "tags": [
		"Pricing / Voice v1",
		"Pricing / Messaging v1",
		"Pricing / PhoneNumbers v1",
		"Pricing / Voice v2",
		"Pricing / Trunking v2",
	]},
	{"name": "Account telemetry", "tags": ["Notifications"]},
	{"name": "Monitor Alerts", "tags": ["Monitor / Alerts"]},
	{"name": "SIP trunking", "tags": [
		"SIP / Domains",
		"SIP / Domains / Recording",
		"SIP / Domains / InboundProcessingRegion",
		"SIP / Domains / CredentialListMappings",
		"SIP / Domains / IpAccessControlListMappings",
		"SIP / Auth / Calls / CredentialListMappings",
		"SIP / Auth / Calls / IpAccessControlListMappings",
		"SIP / Auth / Registrations / CredentialListMappings",
		"SIP / CredentialLists",
		"SIP / CredentialLists / Credentials",
		"SIP / IpAccessControlLists",
		"SIP / IpAccessControlLists / IpAddresses",
		"SIP / Registrations",
	]},
	{"name": "Voice trunking", "tags": [
		"Voice trunking / IpRecords",
		"Voice trunking / SourceIpMappings",
		"Voice trunking / ByocTrunks",
		"Voice trunking / ConnectionPolicies",
		"Voice trunking / DialingPermissions",
	]},
	{"name": "Conversations", "tags": [
		"Conversations",
		"Conversations / Messages",
		"Conversations / Participants",
		"Conversations / Webhooks",
		"Conversations / Roles",
		"Conversations / Users",
		"Conversations / Credentials",
		"Conversations / Configuration",
		"Conversations / Services",
	]},
	{"name": "AI Assistants", "tags": [
		"AI Assistants",
		"AI Assistants / Tools",
		"AI Assistants / Knowledge",
		"AI Assistants / Sessions",
		"AI Assistants / Feedback",
		"AI Assistants / Policies",
	]},
	{"name": "Recordings (top-level)", "tags": ["Recordings", "Recordings / Transcriptions"]},
	{"name": "Diagnostics", "tags": ["Diagnostics"]},
]


# Per-operation overrides for endpoints whose upstream prose either leaks
# internal runtime details (payment connector vendor names, internal flag
# names) or describes behavior that has since changed in the runtime but
# is not yet refreshed in the upstream YAML. Each entry can override
# `summary`, `description`, or both. Keyed by (path, method).
OPERATION_OVERRIDES = {
	("/2010-04-01/Accounts/{AccountSid}/Calls/{CallSid}/Payments.json", "post"): {
		"description":
			"Initiates a `<Pay>` session against the live call leg. Every `<Pay>` "
			"attribute is accepted and validated. The card-capture runtime is "
			"enabled per account — contact support to turn it on. `IdempotencyKey` "
			"is accepted and persisted for diagnostic visibility.",
	},
	("/2010-04-01/Accounts/{AccountSid}/Calls/{CallSid}/Payments/{Sid}.json", "post"): {
		"description":
			"Updates a `<Pay>` session against the live call leg. The card-capture "
			"runtime is enabled per account — contact support to turn it on.",
	},
}


def tag_for_path(path):
	"""Return the tag name for an OpenAPI path. Full-path rules win first
	(they target endpoints outside the /AccountSid/ namespace, e.g. /v1/*,
	/v2/*, and the account-self endpoint). Otherwise strip /AccountSid/ and
	apply the tail rules."""
	if path in DIAG_PATHS:
		return "Diagnostics"
	for pattern, tag in FULL_PATH_RULES:
		if pattern.match(path):
			return tag
	# Strip /2010-04-01/Accounts/{AccountSid}
	m = re.match(r"^/[^/]+/Accounts/\{[^}]+\}(/.*)$", path)
	tail = m.group(1) if m else path
	for pattern, tag in TAG_RULES:
		if pattern.match(tail):
			return tag
	return "Other"


def tag_for_operation(path, op):
	"""/v1/Services is shared by Conversations and Messaging Services and is
	routed by Host. Operations upstream tags as Messaging-only (Messaging
	Service update, sender pool) go under Messaging; shared ones keep the
	path-based tag."""
	upstream = op.get("tags") or []
	if upstream and all(t.startswith("MessagingV1") for t in upstream):
		return "Messaging Services"
	return tag_for_path(path)


def main():
	text, source = read_source(sys.argv[1] if len(sys.argv) > 1 else None)
	print(f"Source: {source}")
	spec = yaml.safe_load(text)

	# Brand sweep
	spec = rewrite_branding(spec)
	spec = apply_runtime_track_overrides(spec)

	# Title + product name
	spec["info"]["title"] = "VoiceML — Twilio-compatible REST API"
	spec["info"]["contact"]["name"] = "VoiceTel"
	# Single canonical server
	spec["servers"] = [{
		"url": "https://voiceml.voicetel.com",
		"description": "VoiceTel VoiceML compatibility surface",
	}]

	# Apply tags + per-endpoint description overrides
	tags_seen = set()
	paths = spec.get("paths", {})
	for path, path_item in paths.items():
		for method, op in path_item.items():
			if method not in ("get", "post", "put", "delete", "patch", "options", "head"):
				continue
			tag = tag_for_operation(path, op)
			tags_seen.add(tag)
			op["tags"] = [tag]
			override = OPERATION_OVERRIDES.get((path, method))
			if override:
				for k, v in override.items():
					op[k] = v

	# Declare the tags at root level so Redoc renders them in the sidebar
	spec["tags"] = [{"name": t} for t in sorted(tags_seen)]

	# x-tagGroups for the high-level outline
	spec["x-tagGroups"] = [
		{"name": g["name"], "tags": [t for t in g["tags"] if t in tags_seen]}
		for g in TAG_GROUPS
	]

	# Write JSON (existing build-api-docs.mjs filters for .json)
	OUT.parent.mkdir(parents=True, exist_ok=True)
	with open(OUT, "w") as f:
		json.dump(spec, f, indent=2, ensure_ascii=False)
	print(f"Wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size} bytes)")
	print(f"Tags: {sorted(tags_seen)}")


if __name__ == "__main__":
	main()
