# Journeys and feature maps

## The first journey

A journey drives the built app as a user would:

```ts
export async function counts(session: Session): Promise<void> {
	await session.launch();
	const button = () => session.page.getByRole("button", { name: /Count/ });
	await button().click();
	await session.check("One click counts one", async () => (await button().textContent()) === "Count: 1");
	await session.close();
	await session.launch();
	await session.check("The count survives a restart", async () => (await button().textContent()) === "Count: 1");
}
```

`Session` extends `JourneySession` with what your app needs, and `session.launch` calls its `start`. A check given a
function polls it, and must be awaited: `lintJourneys` fails on one that reads the page once, or that nobody awaits.
`runJourneys` fails a journey that checked nothing. `staleInput` refuses a build older than its sources, because a
journey runs the build, and a change it hasn't seen would pass.

## The feature map

`docs/feature-map.md` lists every feature, how a user reaches it, and what verifies it:

```md
- **Counting.** Click the button; the count goes up and survives a restart.
  - ✅ counts › "One click counts one"
  - ✅ counts › "The count survives a restart"
```

`checkFeatureMap` fails when a cited check doesn't exist, or a feature doesn't say how it's verified. A known gap is a
`❌` line, left visible.

## Journeys at once

`runJourneys` runs one journey at a time unless given `concurrency`. Each session has a profile and scratch folder of
its own, so journeys can run side by side; pass `alone` to keep those that need the machine to themselves (window
focus, native menus, frame rates) for after the rest, one at a time:

```ts
await runJourneys({ chosen, run, evidence, concurrency: 2, alone: (journey) => JOURNEYS[journey].alone !== undefined,
	open: (journey, evidence, log) => new Session(journey, { evidence, log, keep: false, osCapture: false }) });
```

`open` gets a `log` for the journey's lines; a session given it as an option sends its checks there. Run at once, each
journey's lines print together when it ends. Sessions keep drawing while covered (`unthrottled`, on unless set false),
since a window covered by another journey's would otherwise stop drawing and stall what polls on frames.

Each journey's row in `report.json` has the `seconds` it took, and the run ends with the longest
(`Longest: packaged 70s, turns 36s, …`). A run at once lasts at least as long as the last journey started, so start
the longest first in `chosen`.

## Runtime evidence for a feature map

Pass `featureMap: { path }` to `runJourneys` when running the whole map. Each journey citation must resolve to a
passing journey in that run, and each named check must appear among its passed observations. The runner records gaps in
`missing-citations.json` beside the normal report. Use the static feature-map check for partial runs. For custom
citations verified by another checker, supply their patterns in `featureMap.custom`.

Run `marram map-diff origin/main docs/feature-map.md` from the project root in PR review to list verification
obligations removed since the merge base. Removals are informational so a maintainer can review intentional changes.

## Typed Electron IPC

Declare operations with the argument and reply types in shared code, for example
`defineIpc("counter", { increment: operation<() => number>() })`. Import both helpers from
`@raresportan/marram/electron/ipc`. In the host, call `contract.handle(register, handlers)` with a handler
for each operation. In preload, `contract.client(invoke)` builds the matching promise-returning methods.
Tally's counter demonstrates both Electron adapters. The contract checks TypeScript callers and handlers at build
time, not at run time, so validate untrusted arguments in the handlers. `register` receives each channel's handler,
which takes Electron's event first, so it is the place to check the sender:

```ts
counterIpc.handle((channel, handler) => ipcMain.handle(channel, (event, ...args) => {
	if (event.senderFrame?.url !== trustedUrl) throw new Error(`${channel} from an untrusted frame`);
	return handler(event, ...args);
}), handlers);
```
