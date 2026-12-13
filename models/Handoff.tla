---- MODULE Handoff ----
\* A hook's verdict on the work it guards: judge in packages/marram/src/core/hook.mjs, and the gate it starts,
\* packages/marram/src/core/gate.mjs.
\*
\* The hook notes the working tree and the cache inputs (its snapshot). A pass or failure cached for that snapshot is its
\* answer. Otherwise it starts a gate of its own, which notes the files as it starts, runs the checks, and records its
\* verdict in the shared cache only if the files end as they started and none was written meanwhile (stamps and touched
\* in gate-state.mjs). It tells the hook how it went, for which tree and inputs. The hook accepts only its own gate's
\* pass, for its own snapshot, with the files still as they were.
\*
\* Around them anything can happen between any two steps: files and inputs are edited, by a person or by a check
\* itself (as in R01, a check that puts an input back), other gates cache genuine passes, and cached entries expire
\* (gate.cache.maxAgeMs, which can be a millisecond, as in R03).
\*
\* Sound says a hook accepts only work whose checks pass. Complete says a hook whose own gate passed on its snapshot,
\* with nothing changed since, accepts. Each of the design's two choices is a constant, so a configuration can switch
\* it back to what this branch fixed and the checker must find the bug again:
\*   ReadCacheAfterRun: after its gate exits, the hook asks the shared cache for the files as they are then (R01, R03).
\*   SeesTouches: the gate notices a file written during its run even if it's put back as it was. Without it, comparing
\*     only a run's start and end, an edit undone mid-run passes code whose checks fail.
\* A file that gate.rewrites lists is one the gate doesn't watch: for it, the gate is as with SeesTouches off.
EXTENDS Naturals

CONSTANTS Trees, Inputs, MaxEdits, ReadCacheAfterRun, SeesTouches

VARIABLES good, tree, input, cache, edits,
          hpc, hT, hI, decision, owed,
          cpc, cT, cI, disturbed, exitOk, sent, sentPassed, sentT, sentI
vars == <<good, tree, input, cache, edits, hpc, hT, hI, decision, owed, cpc, cT, cI, disturbed, exitOk, sent, sentPassed, sentT, sentI>>

Entries == {"none", "pass", "fail"}
AnyTree == CHOOSE t \in Trees : TRUE
AnyInput == CHOOSE i \in Inputs : TRUE

TypeOK ==
    /\ good \in [Trees -> [Inputs -> BOOLEAN]]
    /\ tree \in Trees /\ input \in Inputs
    /\ cache \in [Trees -> [Inputs -> Entries]]
    /\ edits \in 0..MaxEdits
    /\ hpc \in {"start", "lookup", "wait", "done"}
    /\ decision \in {"none", "accept", "reject"}
    /\ owed \in BOOLEAN
    /\ cpc \in {"idle", "spawned", "running", "exited"}
    /\ disturbed \in BOOLEAN /\ exitOk \in BOOLEAN /\ sent \in BOOLEAN /\ sentPassed \in BOOLEAN

Init ==
    \* Whether the checks pass on each tree with each input: any combination.
    /\ good \in [Trees -> [Inputs -> BOOLEAN]]
    /\ tree \in Trees /\ input \in Inputs
    \* Earlier runs left verdicts: a pass only where the checks pass, a failure anywhere (a flaky check).
    /\ cache \in [Trees -> [Inputs -> Entries]]
    /\ \A t \in Trees, i \in Inputs : cache[t][i] = "pass" => good[t][i]
    /\ edits = 0
    \* The snapshots are set before they're read; one placeholder each keeps them from multiplying the states.
    /\ hpc = "start" /\ hT = AnyTree /\ hI = AnyInput /\ decision = "none" /\ owed = FALSE
    /\ cpc = "idle" /\ cT = AnyTree /\ cI = AnyInput /\ disturbed = FALSE
    /\ exitOk = FALSE /\ sent = FALSE /\ sentPassed = FALSE /\ sentT = AnyTree /\ sentI = AnyInput

Gate == <<cpc, cT, cI, disturbed, exitOk, sent, sentPassed, sentT, sentI>>

\* treeOf and cacheInputs, as judge starts.
HookStart ==
    /\ hpc = "start"
    /\ hT' = tree /\ hI' = input /\ hpc' = "lookup"
    /\ UNCHANGED <<good, tree, input, cache, edits, decision, owed>> /\ UNCHANGED Gate

\* A cached verdict for the snapshot is the answer; with none, the hook starts its gate.
HookLookup ==
    /\ hpc = "lookup"
    /\ IF cache[hT][hI] = "none"
       THEN /\ hpc' = "wait" /\ cpc' = "spawned" /\ UNCHANGED decision
       ELSE /\ hpc' = "done" /\ cpc' = cpc
            /\ decision' = IF cache[hT][hI] = "pass" THEN "accept" ELSE "reject"
    /\ UNCHANGED <<good, tree, input, cache, edits, hT, hI, owed, cT, cI, disturbed, exitOk, sent, sentPassed, sentT, sentI>>

\* The gate notes the files it runs on.
GateStart ==
    /\ cpc = "spawned"
    /\ cT' = tree /\ cI' = input /\ disturbed' = FALSE /\ cpc' = "running"
    /\ UNCHANGED <<good, tree, input, cache, edits, hpc, hT, hI, decision, owed, exitOk, sent, sentPassed, sentT, sentI>>

\* The checks finish. On the files the gate noted, left alone, they pass where the checks pass; on files that changed
\* under them, they can go either way. A verdict is recorded and sent only for files that end as they started, and with
\* SeesTouches, only if none was written in between.
GateFinish ==
    /\ cpc = "running"
    /\ \E passed \in (IF disturbed THEN BOOLEAN ELSE {good[cT][cI]}) :
          LET kept == tree = cT /\ input = cI /\ (SeesTouches => ~disturbed) IN
          /\ cache' = IF kept THEN [cache EXCEPT ![cT][cI] = IF passed THEN "pass" ELSE "fail"] ELSE cache
          /\ sent' = (kept \/ ~passed)
          /\ sentPassed' = passed /\ sentT' = cT /\ sentI' = cI
          /\ exitOk' = passed
    /\ cpc' = "exited"
    /\ UNCHANGED <<good, tree, input, edits, hpc, hT, hI, decision, owed, cT, cI, disturbed>>

\* The gate has exited. Owed: its own pass, for the snapshot, with the files still as they were.
HookDecide ==
    /\ hpc = "wait" /\ cpc = "exited"
    /\ LET ownPass == exitOk /\ sent /\ sentPassed /\ sentT = hT /\ sentI = hI
           unchanged == tree = hT /\ input = hI
           accept == IF ReadCacheAfterRun THEN cache[hT][input] = "pass" ELSE ownPass /\ unchanged
       IN /\ decision' = IF accept THEN "accept" ELSE "reject"
          /\ owed' = (ownPass /\ unchanged)
    /\ hpc' = "done"
    /\ UNCHANGED <<good, tree, input, cache, edits, hT, hI>> /\ UNCHANGED Gate

\* Someone edits the files or an input, a check among them, to anything: back to what a run noted, too.
Edit ==
    /\ edits < MaxEdits
    /\ \E t \in Trees, i \in Inputs :
          /\ (t # tree \/ i # input)
          /\ tree' = t /\ input' = i
    /\ edits' = edits + 1
    /\ disturbed' = (disturbed \/ cpc = "running")
    /\ UNCHANGED <<good, cache, hpc, hT, hI, decision, owed, cpc, cT, cI, exitOk, sent, sentPassed, sentT, sentI>>

\* Another gate, on files it left alone, caches a genuine pass.
OtherGate ==
    /\ \E t \in Trees, i \in Inputs :
          /\ good[t][i] /\ cache[t][i] # "pass"
          /\ cache' = [cache EXCEPT ![t][i] = "pass"]
    /\ UNCHANGED <<good, tree, input, edits, hpc, hT, hI, decision, owed>> /\ UNCHANGED Gate

\* A cached entry expires.
Expire ==
    /\ \E t \in Trees, i \in Inputs :
          /\ cache[t][i] # "none"
          /\ cache' = [cache EXCEPT ![t][i] = "none"]
    /\ UNCHANGED <<good, tree, input, edits, hpc, hT, hI, decision, owed>> /\ UNCHANGED Gate

\* The hook has decided and its gate, if any, has exited: nothing more happens, which isn't a deadlock.
Done ==
    /\ hpc = "done" /\ cpc \in {"idle", "exited"}
    /\ UNCHANGED vars

Next == HookStart \/ HookLookup \/ GateStart \/ GateFinish \/ HookDecide \/ Edit \/ OtherGate \/ Expire \/ Done

Spec == Init /\ [][Next]_vars

\* A hook accepts only work whose checks pass, on the tree and inputs it noted.
Sound == decision = "accept" => good[hT][hI]

\* A hook whose own gate passed on its snapshot, with nothing changed since, accepts.
Complete == owed => decision = "accept"
====
