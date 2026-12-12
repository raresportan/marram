# Marram concepts

**One gate.** "Done" means `marram gate` passed. A pre-push hook refuses code that hasn't, and a Claude Code hook sends a
turn back while it's red. Each project caches its verdict for the current Git tree, so its hooks can reuse a pass on the same code.

**Ratchets.** A rule usually can't be true everywhere on day one. So a site off the list fails with what to do instead,
an entry with no reason fails, and an entry that no longer matches fails until it's removed. The list only shrinks.

**Checks that can fail.** A check that only prints passes whatever the code does, and one that sleeps flakes. So a check
must be able to fail on what it sees, waits only through `until`, and bounds time only against how long the broken
behaviour takes.

**Named mistakes.** A commit that fixes review findings names each one's class and rung. Without that, review only ever
produces point fixes, and nobody sees a class recurring or a rung missing.

See the [guard ladder](../README.md) and [verification guide](verification.md).
