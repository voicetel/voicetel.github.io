// Keep IDs stable once published: Atom subscribers use the date and ID together.
function change(id, url, title, description) {
	return { id, url, title, description };
}

export default [
	{
		date: "2027-01-01",
		entries: [
			change(
				"voiceml-rtc-0-10-6",
				"/docs/voiceml-rtc/",
				"Updated VoiceML RTC to v0.10.6",
				"Pinned npm and CDN links to the latest release. Documented meeting recovery and media fixes from v0.10.5, plus v0.10.6 fixes for refused watch limits, meeting byte reports, output switching and separate incoming-call wakes."
			),
		],
	},
	{
		date: "2026-12-31",
		entries: [
			change(
				"odoo-connector-december",
				"/support/voiceml/integrate-odoo-with-voiceml/",
				"Updated the Odoo connector installation guide",
				"Linked releases 19.0.2.96.0 and 20.0.2.97.0, identified their bundled RTC client and documented relay logging precautions."
			),
			change(
				"conversations-sms-delivery",
				"/conversations/",
				"Clarified SMS delivery in Conversations",
				"Documented service scope, receipt handling, webhook triggers and the media limits for SMS participants."
			),
			change(
				"voiceml-client-configuration",
				"/voiceml/migrate/",
				"Clarified VoiceML migration and webhook setup",
				"Separated REST client configuration from voice webhook routing and updated the compatibility matrix, AI Agents and Pipecat guides."
			),
			change(
				"voiceml-rtc-0-10-4",
				"/docs/voiceml-rtc/",
				"Updated VoiceML RTC to v0.10.4",
				"Pinned npm and CDN links to the latest release. Documented custom-transport publication status and the registered-address and recovery fixes for BLF, voicemail, presence and meeting publishing."
			),
			change(
				"voiceml-rtc-0-10-3",
				"/docs/voiceml-rtc/",
				"Updated VoiceML RTC to v0.10.3 and added seven JavaScript guides",
				"Build a video room, share a screen, record locally, monitor extensions, test call quality, send texts or add camera video and messages to a call."
			),
		],
	},
	{
		date: "2026-12-30",
		entries: [
			change(
				"phone-apps-3-9-7",
				"/phone/applications/",
				"Updated VoiceTel and VoiceML Phone to v3.9.7",
				"Refreshed mobile and desktop downloads, package sizes and SHA-256 checksums. Added contact names on calls, VoiceTel desktop system tray, automatic updates and caller verification badges, and VoiceML voicemail, messaging and registration fixes."
			),
		],
	},
	{
		date: "2026-12-27",
		entries: [
			change(
				"mobile-app-pricing",
				"/pricing/",
				"Added line items for all mobile apps",
				"Replaced the generic Mobile application row with separate no-charge entries for VoiceTel Phone, VoiceML Phone, VoiceTel Messages, and VoiceTel Fax. Browser and desktop application rows and messaging usage rates are unchanged."
			),
			change(
				"openapi-0-9-22-api",
				"/docs/api/v0.9/voiceml/",
				"Updated the VoiceML API reference to v0.9.22",
				"Documented SIP Domain MessageWaiting, Voice v2 Recording Configurations, and SIP credential provisioning-code revocation. The reference now covers 364 operations across 205 paths."
			),
			change(
				"openapi-0-9-22-sdks",
				"/docs/voiceml-sdks/",
				"Updated the VoiceML SDKs to v0.9.22",
				"Linked all eight v0.9.22 language releases and updated the Java coordinate and browser bundle URLs for the SIP Domain MessageWaiting and Voice v2 Recording Configurations resources."
			),
			change(
				"openapi-0-9-22-matrix",
				"/voiceml/compatibility/",
				"Documented the 0.9.22 API additions",
				"Added SIP Domain MessageWaiting, Voice v2 Recording Configurations, and provisioning-code revocation to the compatibility matrix. Programmable Voice now lists 43 groups and 72 rows."
			),
		],
	},
	{
		date: "2026-12-26",
		entries: [
			change(
				"rtc-0-8-1",
				"/docs/voiceml-rtc/",
				"Updated the VoiceML RTC SDK to v0.8.1",
				"Updated package, npm and CDN links and reviewed the tagged source. Added push wake events to Device.EventName, exposed incoming SIP display names as call.parameters.DisplayName, documented the complete public API reference, and fixed far-end transfer recovery. The compatibility matrix is now labelled a 0.8 comparison reviewed 2026-12-21."
			),
		],
	},
	{
		date: "2026-12-23",
		entries: [
			change(
				"bindings-0-9-19-api",
				"/docs/api/v0.9/voiceml/",
				"Updated the VoiceML API reference to v0.9.19",
				"Documented repeatable service-scoped Bindings BindingType and Identity query parameters and more precise Conversations error and 202 responses. The reference remains at 355 operations."
			),
			change(
				"bindings-0-9-19-sdks",
				"/docs/voiceml-sdks/",
				"Updated the VoiceML SDKs to v0.9.19",
				"Linked all eight v0.9.19 language releases and updated the Java coordinate and browser bundle URLs for repeatable Bindings query serialization."
			),
			change(
				"bindings-0-9-19-matrix",
				"/voiceml/compatibility/",
				"Documented repeatable Bindings filters",
				"Added repeatable BindingType and Identity query values to the service-scoped Bindings compatibility notes."
			),
			change(
				"messaging-service-0-9-18-api",
				"/docs/api/v0.9/voiceml/",
				"Updated the VoiceML API reference to v0.9.18",
				"Documented nullable Messaging Service URL fields and the links and us_app_to_person_registered response fields. The reference remains at 355 operations."
			),
			change(
				"messaging-service-0-9-18-sdks",
				"/docs/voiceml-sdks/",
				"Updated the VoiceML SDKs to v0.9.18",
				"Linked all eight v0.9.18 language releases and updated the Java coordinate and browser bundle URLs for the Messaging Service schema update."
			),
			change(
				"messaging-service-0-9-18-matrix",
				"/voiceml/compatibility/",
				"Documented Messaging Service response fields",
				"Added the nullable URL fields, links, and us_app_to_person_registered to the Messaging Services compatibility notes."
			),
		],
	},
	{
		date: "2026-12-22",
		entries: [
			change(
				"archive-delete-api",
				"/docs/api/v0.9/voiceml/",
				"Clarified archived-call deletion in the VoiceML API reference",
				"Updated the reference to v0.9.17. The deletion response now explains asynchronous archive removal and documents HTTP 404 and 503 responses when Bulk Export or archive deletion is not configured; the operation count remains 355."
			),
			change(
				"rtc-0-8-0",
				"/docs/voiceml-rtc/",
				"Updated the VoiceML RTC SDK to v0.8.0",
				"Updated package, npm and CDN links and reviewed the tagged source. Added direct client-to-client calls, cancellation answeredElsewhere, and stable registration across page reloads; the compatibility matrix remains a 0.6.0 comparison."
			),
			change(
				"archive-delete-matrix",
				"/voiceml/compatibility/",
				"Documented archived-call deletion limits",
				"Added the HTTP 404 and 503 responses for unavailable Bulk Export or archive deletion configuration."
			),
			change(
				"conversations-api",
				"/docs/api/v0.9/voiceml/",
				"Updated the VoiceML API reference to v0.9.16",
				"Added message channel metadata and service-scoped user conversation operations, bringing the reference to 355 operations. Service-scoped webhooks now list Configuration.Filters and Configuration.Triggers, and the provisioning-code example matches its documented format."
			),
			change(
				"conversations-sdks",
				"/docs/voiceml-sdks/",
				"Updated the VoiceML SDKs to v0.9.16",
				"Linked all eight v0.9.16 language releases, which cover the 0.9.14 to 0.9.16 API changes, and updated the Java coordinate and browser bundle URLs."
			),
			change(
				"conversations-matrix",
				"/voiceml/compatibility/",
				"Added Conversations operations to the compatibility matrix",
				"Listed message channel metadata and service-scoped user conversation fetch, update and removal."
			),
			change(
				"provision-codes-api",
				"/docs/api/v0.9/voiceml/",
				"Updated the VoiceML API reference to v0.9.14",
				"Added the SIP credential provisioning-code operation, bringing the reference to 350 operations. In Conversations, a message receipt can report a null status, and the address configuration list is named address_configurations."
			),
			change(
				"provision-codes-sdks",
				"/docs/voiceml-sdks/",
				"Updated the VoiceML SDKs to v0.9.13",
				"Linked all eight v0.9.13 language releases, which add SIP credential provisioning codes, and updated the Java coordinate and browser bundle URLs."
			),
			change(
				"provision-codes-matrix",
				"/voiceml/compatibility/",
				"Added SIP credential provisioning codes to the compatibility matrix",
				"Listed provisioning codes as a VoiceML extension with no Twilio equivalent."
			),
			change(
				"odoo-app-store",
				"/support/voiceml/integrate-odoo-with-voiceml/",
				"Linked the Odoo connector’s Apps Store listing",
				"Added the Odoo Apps Store as an install source for VoiceML Connector and VoiceML CRM, alongside the tagged Git checkouts. The modules run on self-hosted Odoo Community and still need the Python dependencies."
			),
			change(
				"odoo-scope",
				"/support/voiceml/integrate-odoo-with-voiceml/",
				"Corrected the Odoo guide’s requirements and limits",
				"Updated the Odoo 20 checkout to 20.0.2.43.0 and the SDK requirement to 0.9.9 or later. Added the connector’s feature scope, network requirements, license and the exact rule for linking calls to leads."
			),
			change(
				"salesforce-status",
				"/support/voiceml/integrate-salesforce-with-voiceml/",
				"Stated the Salesforce connector’s verification status",
				"Added that the connector has not yet been verified against a live Salesforce org, and listed its limits for a pilot: one process, no bundled TURN relay and unconfirmed transfer and conference behavior."
			),
			change(
				"odoo",
				"/support/voiceml/integrate-odoo-with-voiceml/",
				"Added the Odoo implementation guide",
				"Published installation steps for Odoo 19 and 20, with number routing, browser calls, CRM checks and webhook troubleshooting."
			),
			change(
				"salesforce",
				"/support/voiceml/integrate-salesforce-with-voiceml/",
				"Revised the Salesforce setup guide",
				"Separated the tagged connector’s sign-in and restart requirements from newer builds. Added checks for call waiting, transfer and conferencing."
			),
			change(
				"crm-links",
				"/docs/voiceml/",
				"Linked both CRM guides from the documentation hubs",
				"Added links to the Odoo and Salesforce walkthroughs from Documentation, VoiceML, SDKs, Support and Open Source."
			),
			change(
				"voice-api",
				"/docs/api/v0.9/voiceml/",
				"Updated the VoiceML API reference to v0.9.12",
				"Added archived-call deletion and the two Calls Day export operations, bringing the reference to 349 operations."
			),
			change(
				"voice-sdks",
				"/docs/voiceml-sdks/",
				"Updated VoiceML SDK installation links",
				"Linked all eight v0.9.12 language releases and updated the Java coordinate and browser examples for jsDelivr and unpkg."
			),
			change(
				"sdks",
				"/docs/sdks/",
				"Linked VoiceTel SDK release tags",
				"Added direct links for the twelve v2.2.21 language SDKs and corrected runtime requirements, including Java 17."
			),
			change(
				"matrix",
				"/voiceml/compatibility/",
				"Updated archived-call compatibility",
				"Documented asynchronous removal from Bulk Export and distinguished it from deleting a Voice API record."
			),
			change(
				"feed",
				"/changelog/",
				"Updated the website changelog and Atom feed",
				"Added dated change summaries, separate entries for repeated updates to a page and an Atom discovery link in the site header."
			),
		],
	},
	{
		date: "2026-12-21",
		entries: [
			change(
				"voice-api",
				"/docs/api/v0.9/voiceml/",
				"Updated the VoiceML reference through v0.9.11",
				"Added new operations and clarified audio track defaults for streaming and transcription."
			),
			change(
				"rtc",
				"/docs/voiceml-rtc/",
				"Published the RTC SDK guide",
				"Linked examples for a browser softphone, CDN installation and migration from Twilio’s Voice SDK."
			),
			change(
				"matrix",
				"/voiceml/compatibility/",
				"Expanded the compatibility matrix",
				"Added account key operations and identified API families outside the supported migration scope."
			),
		],
	},
	{
		date: "2026-12-17",
		entries: [
			change(
				"streams",
				"/voiceml/compatibility/",
				"Clarified media streams and user-defined messages",
				"Updated the notes on track selection and delivery to client call legs."
			),
		],
	},
	{
		date: "2026-12-15",
		entries: [
			change(
				"twilio",
				"/voiceml/vs-twilio/",
				"Added a Twilio migration comparison",
				"Documented migration checks and differences in call handling."
			),
			change(
				"telnyx",
				"/voiceml/vs-telnyx/",
				"Added a Telnyx comparison",
				"Outlined how to compare call flows and media streams."
			),
			change(
				"signalwire",
				"/voiceml/vs-signalwire/",
				"Added a SignalWire comparison",
				"Outlined compatibility and continuity checks for voice applications."
			),
		],
	},
	{
		date: "2026-12-09",
		entries: [
			change(
				"csp",
				"/docs/api/v7.8/csp/",
				"Corrected Campaign Registry error examples",
				"Formatted the support address as code in the CSP API reference."
			),
			change(
				"accessibility",
				"/docs/",
				"Improved link and code readability",
				"Underlined links in running text and wrapped long lines in highlighted examples."
			),
		],
	},
	{
		date: "2026-12-08",
		entries: [
			change(
				"salesforce",
				"/support/voiceml/integrate-salesforce-with-voiceml/",
				"Added a Salesforce integration walkthrough",
				"Published steps for connecting Service Cloud Voice agents to VoiceML."
			),
			change(
				"pipecat",
				"/support/voiceml/integrate-pipecat-with-voiceml/",
				"Added a Pipecat walkthrough",
				"Published a VoiceML Media Streams example for a Pipecat voice agent."
			),
		],
	},
	{
		date: "2026-12-07",
		entries: [
			change(
				"diversion",
				"/support/voice/sip-trunking/diversion-headers/",
				"Added SIP Diversion header guidance",
				"Explained how RFC 5806 headers describe forwarded calls."
			),
		],
	},
	{
		date: "2026-12-05",
		entries: [
			change(
				"signup",
				"/signup/",
				"Clarified signup eligibility and identity checks",
				"Updated the requirements for individuals and businesses, including proof of address, mobile verification and signatures."
			),
			change(
				"accessibility",
				"/docs/api/",
				"Improved keyboard access and small-screen layouts",
				"Made scrollable content keyboard accessible and adjusted long commands, tables and API reference contrast."
			),
		],
	},
	{
		date: "2026-12-04",
		entries: [
			change(
				"signup",
				"/signup/",
				"Updated signup responses",
				"Added handling for rejected submissions and widened the verification dialog."
			),
		],
	},
	{
		date: "2026-12-03",
		entries: [
			change(
				"search",
				"/",
				"Added site search and Markdown links",
				"Added search suggestions to the footer and links to Markdown versions of website content."
			),
			change(
				"calling",
				"/support/ai-agents/",
				"Published the AI calling compliance guides",
				"Linked consent, calling restrictions, inbound and outbound call flows and a launch checklist."
			),
		],
	},
	{
		date: "2026-11-30",
		entries: [
			change(
				"desktop",
				"/phone/applications/desktop/",
				"Documented desktop agent access",
				"Added information about MCP access in the desktop applications."
			),
		],
	},
	{
		date: "2026-11-29",
		entries: [
			change(
				"downloads",
				"/phone/applications/",
				"Updated phone app links to v3.9.6",
				"Refreshed download links, store version information and the web phone client."
			),
		],
	},
	{
		date: "2026-11-24",
		entries: [
			change(
				"terms",
				"/legal/",
				"Updated terms for AI agents",
				"Added terms covering AI agents and access tools."
			),
		],
	},
	{
		date: "2026-11-23",
		entries: [
			change(
				"fax",
				"/phone/applications/mobile/ios/",
				"Added the VoiceTel Fax App Store link",
				"Updated the iPhone installation options for fax users."
			),
		],
	},
	{
		date: "2026-11-22",
		entries: [
			change(
				"desktop",
				"/phone/applications/desktop/",
				"Added desktop Fax and Messages downloads",
				"Listed both applications alongside the desktop phone downloads."
			),
		],
	},
	{
		date: "2026-11-20",
		entries: [
			change(
				"api",
				"/docs/api/v2.2/",
				"Updated the VoiceTel API reference to v2.2.21",
				"Documented fax operations, carrier lookups, directory listings and additional error responses."
			),
			change(
				"playground",
				"/docs/api/v2.2/playground/",
				"Expanded the API playground",
				"Added multipart form requests and binary response handling."
			),
			change(
				"sdks",
				"/docs/sdks/",
				"Updated JVM installation instructions",
				"Revised the Java, Kotlin and Scala package coordinates for v2.2.21."
			),
			change(
				"matrix",
				"/voiceml/compatibility/",
				"Revised the compatibility matrix",
				"Corrected notes for account balances and user-defined messages."
			),
		],
	},
	{
		date: "2026-11-18",
		entries: [
			change(
				"pipecat",
				"/docs/voiceml/pipecat/",
				"Published the Pipecat integration guide",
				"Linked the example project and documented how to connect a voice agent."
			),
			change(
				"messages",
				"/phone/applications/mobile/",
				"Added VoiceTel Messages download links",
				"Updated installation guidance for Android and iPhone."
			),
		],
	},
	{
		date: "2026-11-16",
		entries: [
			change(
				"terms",
				"/legal/",
				"Added child safety standards",
				"Updated the legal terms with child safety and abuse prevention standards."
			),
			change(
				"apps",
				"/phone/applications/",
				"Updated mobile and desktop app listings",
				"Refreshed version information for v3.9.2."
			),
		],
	},
	{
		date: "2026-11-11",
		entries: [
			change(
				"verstat",
				"/docs/voiceml/verstat/",
				"Added the VerStat reference",
				"Documented caller verification values, including the unsuffixed RFC forms."
			),
			change(
				"apps",
				"/phone/applications/",
				"Updated app links and permission guides",
				"Refreshed v3.8.8 downloads and added Android and iOS permission instructions."
			),
		],
	},
	{
		date: "2026-10-29",
		entries: [
			change(
				"downloads",
				"/voiceml/phone/",
				"Updated VoiceML Phone downloads",
				"Changed the download links to v3.8.6."
			),
		],
	},
	{
		date: "2026-10-22",
		entries: [
			change(
				"tickets",
				"/docs/api/v2.2/",
				"Clarified support ticket responses",
				"Documented the ticket fields visible to customers."
			),
		],
	},
	{
		date: "2026-10-21",
		entries: [
			change(
				"gateways",
				"/docs/api/v2.1/gateways/",
				"Updated gateway routing documentation",
				"Added the VoiceML and mobile system routes to the gateway reference."
			),
			change(
				"voiceml",
				"/docs/voiceml-sdks/",
				"Refreshed VoiceML SDK and API documentation",
				"Updated the reference and installation details for v0.9.5."
			),
		],
	},
	{
		date: "2026-10-19",
		entries: [
			change(
				"studio",
				"/voiceml/studio/",
				"Added VoiceML Studio links",
				"Published the Studio overview and linked the visual call flow editor across the site."
			),
		],
	},
	{
		date: "2026-10-18",
		entries: [
			change(
				"sdks",
				"/docs/voiceml-sdks/",
				"Revised VoiceML SDK coverage notes",
				"Updated installation details for v0.9.3 and clarified the SDK coverage description."
			),
		],
	},
	{
		date: "2026-10-17",
		entries: [
			change(
				"voice-api",
				"/docs/api/v0.9/voiceml/",
				"Updated the VoiceML API reference to v0.9.2",
				"Refreshed the published specification and SDK installation examples."
			),
			change(
				"api",
				"/docs/api/v2.2/",
				"Revised VoiceTel API examples",
				"Updated the reference to v2.2.17 and replaced example identifiers with placeholders."
			),
		],
	},
	{
		date: "2026-10-16",
		entries: [
			change(
				"examples",
				"/support/voiceml/",
				"Expanded the VoiceML examples library",
				"Moved the PBX walkthrough into the examples section and added thirteen call flow guides."
			),
		],
	},
	{
		date: "2026-10-15",
		entries: [
			change(
				"pbx",
				"/support/voiceml/build-a-pbx-with-voiceml/",
				"Published the PBX walkthrough",
				"Added a worked example of building a phone system with VoiceML."
			),
			change(
				"validator",
				"/voiceml/validator/",
				"Corrected the VoiceML validator",
				"Updated the schema used to check voice markup elements."
			),
		],
	},
	{
		date: "2026-10-14",
		entries: [
			change(
				"api",
				"/docs/api/v2.2/",
				"Updated the VoiceTel API reference",
				"Published the v2.2.14 specification."
			),
		],
	},
	{
		date: "2026-10-13",
		entries: [
			change(
				"messaging",
				"/support/messaging/",
				"Added messaging compliance guidance",
				"Published registration guidance, templates and links to the SMS opt-in and unsubscribe forms."
			),
		],
	},
	{
		date: "2026-10-08",
		entries: [
			change(
				"migration",
				"/",
				"Corrected the migration diagram",
				"The homepage diagram now identifies the VoiceML account as the source of replacement credentials."
			),
		],
	},
	{
		date: "2026-10-06",
		entries: [
			change(
				"spam",
				"/support/voice/addressing-spam-labeled-calls/",
				"Added help for calls labeled as spam",
				"Published review contacts and links to call analytics providers."
			),
			change(
				"privacy",
				"/legal/",
				"Expanded the privacy policy",
				"Clarified the privacy and termination provisions."
			),
		],
	},
	{
		date: "2026-10-05",
		entries: [
			change(
				"navigation",
				"/",
				"Updated the website header",
				"Restored the original logo styling and menu bar color."
			),
		],
	},
	{
		date: "2026-10-04",
		entries: [
			change(
				"home",
				"/",
				"Revised homepage navigation",
				"Replaced the carousel with six platform tabs and linked product illustrations."
			),
			change(
				"dashboard",
				"/voiceml/dashboard/",
				"Added VoiceML Dashboard links",
				"Published the dashboard overview and sign-in links."
			),
			change(
				"phone",
				"/voiceml/phone/",
				"Added the VoiceML Phone page",
				"Linked app listings and updated phone downloads to v3.8.4."
			),
		],
	},
];
