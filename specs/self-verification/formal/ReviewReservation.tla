--------------------------- MODULE ReviewReservation ---------------------------
EXTENDS Naturals, FiniteSets, TLC
CONSTANT UseLock
Actors == {1, 2}
VARIABLES phase, lock, ledger, seq, usedNonces, accepted
vars == <<phase, lock, ledger, seq, usedNonces, accepted>>

Init ==
    /\ phase = [a \in Actors |-> "acquire"]
    /\ lock = 0
    /\ ledger = 0
    /\ seq = 0
    /\ usedNonces = {}
    /\ accepted = {}

Acquire(a) ==
    /\ phase[a] = "acquire"
    /\ IF UseLock THEN lock = 0 ELSE TRUE
    /\ lock' = IF UseLock THEN a ELSE lock
    /\ phase' = [phase EXCEPT ![a] = "check"]
    /\ UNCHANGED <<ledger, seq, usedNonces, accepted>>

Check(a) ==
    /\ phase[a] = "check"
    /\ phase' = [phase EXCEPT ![a] = IF ledger = 0 /\ ~(1 \in usedNonces) THEN "publish" ELSE "release"]
    /\ UNCHANGED <<lock, ledger, seq, usedNonces, accepted>>

Publish(a) ==
    /\ phase[a] = "publish"
    /\ ledger' = ledger + 1
    /\ seq' = seq + 1
    /\ usedNonces' = usedNonces \cup {1}
    /\ accepted' = accepted \cup {a}
    /\ phase' = [phase EXCEPT ![a] = "release"]
    /\ UNCHANGED lock

Release(a) ==
    /\ phase[a] = "release"
    /\ lock' = IF UseLock THEN 0 ELSE lock
    /\ phase' = [phase EXCEPT ![a] = "done"]
    /\ UNCHANGED <<ledger, seq, usedNonces, accepted>>

Next == \E a \in Actors: Acquire(a) \/ Check(a) \/ Publish(a) \/ Release(a)
Spec == Init /\ [][Next]_vars

OneAccepted == Cardinality(accepted) <= 1
NonceSingleUse == ledger <= 1
SequenceConsistent == seq = ledger

\* Vacuity floor (v23-audit-remediation REQ-024): the baseline must reach at least
\* this many distinct states. Checked by run-formal-gate.mjs via cfg POSTCONDITION;
\* must equal mapping.json min_distinct_states (80% of the measured count).
MinStatesReached == TLCGet("stats").distinct >= 12
================================================================================
