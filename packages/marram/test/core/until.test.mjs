// `scales` tells linear work from quadratic, also on a loaded machine. Load is played by stalls: after every few
// milliseconds of work the next spin stalls for longer, as a process does when others take its core. A short run can
// miss them all; a long one can't.
import assert from "node:assert/strict";
import { test } from "node:test";
import { scales } from "../../src/core/until.js";

/** Busy for `ms`. */
function spin(ms) {
	const end = performance.now() + ms;
	while (performance.now() < end);
}

/** Work that stalls for `stallMs` after each `everyMs` of its own time, counted across calls. */
function stalling(everyMs, stallMs) {
	let since = 0;
	return (ms) => {
		while (ms > 0) {
			const step = Math.min(ms, everyMs - since);
			spin(step);
			ms -= step;
			since += step;
			if (since >= everyMs) {
				spin(stallMs);
				since = 0;
			}
		}
	};
}

const from = 2000, to = 20_000;
const linear = (work) => (size) => () => work(size * 0.0005);
const quadratic = (work) => (size) => () => work(size * size * 2.5e-7);

test("linear work passes", () => {
	scales("linear", linear(spin), { from, to, exponent: 1.3 });
});

test("quadratic work fails", () => {
	assert.throws(() => scales("quadratic", quadratic(spin), { from, to, exponent: 1.3 }), /quadratic: from 2000 to 20000 .* growing as size\^(1\.9|2\.)\d*, above size\^1\.3/);
});

test("linear work passes when load stalls long runs more often than short ones", () => {
	// A run at `from` (1 ms) can fall between stalls; one at `to` (10 ms) always meets two or three.
	scales("linear under load", linear(stalling(4, 8)), { from, to, exponent: 1.3 });
});

test("quadratic work still fails under the same load", () => {
	assert.throws(() => scales("quadratic under load", quadratic(stalling(4, 8)), { from, to, exponent: 1.3 }), /above size\^1\.3/);
});
