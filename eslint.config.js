import globals from "globals";

export default [
	{
		ignores: [
			"src/assets/js/phone-web.js",
			"src/assets/js/phone-web-helpers.js",
			"src/assets/js/phone-web-update-banner.js",
			"src/assets/js/phone-web-console-message.js",
			"src/assets/js/phone-web-http-reason.js",
			"src/assets/js/phone-web-provisioning.js",
			"src/assets/js/phone-web-provisioning-remote.js",
			"src/assets/js/phone-web-agent-commands.js",
		],
	},
	{
		files: ["src/assets/js/**/*.js", "tools/**/*.{js,mjs}", "eleventy.config.js"],
		languageOptions: {
			ecmaVersion: 2024,
			sourceType: "module",
			globals: {
				...globals.browser,
				...globals.node,
			},
		},
		rules: {
			"no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
			"no-undef": "error",
			"no-var": "error",
			"prefer-const": "error",
			eqeqeq: ["error", "always"],
		},
	},
];
