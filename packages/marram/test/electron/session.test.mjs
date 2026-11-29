// What a journey session's bootstrap sets up before the app's main runs. Run: npm test -w @raresportan/marram
import assert from "node:assert/strict";
import { test } from "node:test";
import { bootstrapScript } from "../../src/electron/bootstrap.ts";

test("a session keeps drawing while covered unless told not to, so a covered window doesn't stall a journey", () => {
	const main = "/app/main.js";
	assert.match(bootstrapScript("/profile", { main }), /disable-backgrounding-occluded-windows/);
	assert.match(bootstrapScript("/profile", { main }), /setBackgroundThrottling\(false\)/);
	assert.doesNotMatch(bootstrapScript("/profile", { main, unthrottled: false }), /disable-backgrounding-occluded-windows|setBackgroundThrottling/);
});

test("the bootstrap sets the session's profile before it runs the app's main", () => {
	const script = bootstrapScript("/profile", { main: "/app/main.js", prelude: ["globalThis.recorded = [];"] });
	/** Where `text` is in the script, which it must hold: a missing line would compare as -1, before everything. */
	const at = (text) => {
		const index = script.indexOf(text);
		assert.notEqual(index, -1, `the bootstrap has ${text}`);
		return index;
	};
	assert.ok(at(`app.setPath("userData", "/profile")`) < at("globalThis.recorded"));
	assert.ok(at("globalThis.recorded") < at("await import("));
});
