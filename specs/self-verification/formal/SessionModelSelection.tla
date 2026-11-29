--------------------------- MODULE SessionModelSelection ---------------------------
EXTENDS Naturals, TLC
CONSTANT GuardCancelledConfirm

VARIABLES status, hasMain, profileSynced, catalogStale, confirmedFromCancelled
vars == <<status, hasMain, profileSynced, catalogStale, confirmedFromCancelled>>

Init ==
    /\ status = "pending"
    /\ hasMain = FALSE
    /\ profileSynced = FALSE
    /\ catalogStale = FALSE
    /\ confirmedFromCancelled = FALSE

SetMain ==
    /\ status \in {"pending", "confirmed"}
    /\ hasMain' = TRUE
    /\ status' = "pending"
    /\ profileSynced' = FALSE
    /\ UNCHANGED <<catalogStale, confirmedFromCancelled>>

SetRole ==
    /\ status \in {"pending", "confirmed"}
    /\ status' = "pending"
    /\ profileSynced' = FALSE
    /\ UNCHANGED <<hasMain, catalogStale, confirmedFromCancelled>>

Confirm ==
    /\ hasMain = TRUE
    /\ IF GuardCancelledConfirm THEN status = "pending" ELSE status \in {"pending", "cancelled"}
    /\ confirmedFromCancelled' = (status = "cancelled")
    /\ status' = "confirmed"
    /\ profileSynced' = TRUE
    /\ UNCHANGED <<hasMain, catalogStale>>

ConfirmRollback ==
    /\ status = "pending"
    /\ hasMain = TRUE
    /\ status' = "pending"
    /\ profileSynced' = FALSE
    /\ UNCHANGED <<hasMain, catalogStale, confirmedFromCancelled>>

Cancel ==
    /\ status \in {"pending", "confirmed"}
    /\ status' = "cancelled"
    /\ profileSynced' = FALSE
    /\ UNCHANGED <<hasMain, catalogStale, confirmedFromCancelled>>

Refresh ==
    /\ status \in {"pending", "confirmed", "cancelled"}
    /\ status' = "pending"
    /\ catalogStale' = FALSE
    /\ profileSynced' = FALSE
    /\ confirmedFromCancelled' = FALSE
    /\ UNCHANGED hasMain

ExpireCatalog ==
    /\ catalogStale = FALSE
    /\ catalogStale' = TRUE
    /\ UNCHANGED <<status, hasMain, profileSynced, confirmedFromCancelled>>

Next ==
    \/ SetMain \/ SetRole \/ Confirm \/ ConfirmRollback \/ Cancel \/ Refresh \/ ExpireCatalog

Spec == Init /\ [][Next]_vars

ConfirmedRequiresMainAndSync ==
    (status = "confirmed") => (hasMain = TRUE /\ profileSynced = TRUE)

CancelledNeverConfirmsWithoutRefresh ==
    ~(status = "confirmed" /\ confirmedFromCancelled = TRUE)

CancelledHasNoActiveSync ==
    (status = "cancelled") => (profileSynced = FALSE)

\* Vacuity floor (v23-audit-remediation REQ-024): the baseline must reach at least
\* this many distinct states. Checked by run-formal-gate.mjs via cfg POSTCONDITION;
\* must equal mapping.json min_distinct_states (80% of the measured count).
MinStatesReached == TLCGet("stats").distinct >= 8
====================================================================================
