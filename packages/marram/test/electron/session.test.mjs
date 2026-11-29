// What a journey session's bootstrap sets up before the app's main runs. Run: npm test -w @raresportan/marram
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { JourneySession } from "../../src/electron/session.ts";

/** The bootstrap a session writes for `launch`; the launch itself fails, as there's no app to start. */
async function bootstrapFor(launch) {
	const evidence = mkdtempSync(join(tmpdir(), "marram-session-"));
	const session = new (class extends JourneySession {
		open() {
			return this.start({ executablePath: join(evidence, "no-such-electron"), main: join(evidence, "main.js"), ...launch });
		}
	})("bootstrap", { evidence, keep: false, osCapture: false, log: () => {} });
	try {
		await assert.rejects(session.open());
		const [file] = readdirSync(session.scratch).filter((name) => name.startsWith("bootstrap-"));
		return readFileSync(join(session.scratch, file), "utf8");
	} finally {
		await session.dispose();
		rmSync(evidence, { recursive: true, force: true });
	}
}

test("a session keeps drawing while covered unless told not to, so a covered window doesn't stall a journey", async () => {
	assert.match(await bootstrapFor({}), /disable-backgrounding-occluded-windows/);
	assert.match(await bootstrapFor({}), /setBackgroundThrottling\(false\)/);
	assert.doesNotMatch(await bootstrapFor({ unthrottled: false }), /disable-backgrounding-occluded-windows|setBackgroundThrottling/);
});
