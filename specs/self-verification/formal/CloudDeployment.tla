--------------------------- MODULE CloudDeployment ---------------------------
EXTENDS Naturals, TLC
CONSTANT EnforceApplyGuards

States == {
    "INIT", "ROUTED", "PLANNED", "LOCAL_VALIDATED",
    "PREPARE_AUTHORIZED", "PREVIEW_READY",
    "APPLY_AUTHORIZED", "EXECUTING", "OBSERVED",
    "VERIFIED", "EVIDENCE_COMPLETE", "BLOCKED"
}

VARIABLES state, previewFresh, approvalValid, lockValid
vars == <<state, previewFresh, approvalValid, lockValid>>

Init ==
    /\ state = "INIT"
    /\ previewFresh = FALSE
    /\ approvalValid = FALSE
    /\ lockValid = TRUE

Route ==
    /\ state = "INIT"
    /\ state' = "ROUTED"
    /\ UNCHANGED <<previewFresh, approvalValid, lockValid>>

Plan ==
    /\ state = "ROUTED"
    /\ state' = "PLANNED"
    /\ UNCHANGED <<previewFresh, approvalValid, lockValid>>

LocalValidate ==
    /\ state = "PLANNED"
    /\ lockValid = TRUE
    /\ state' = "LOCAL_VALIDATED"
    /\ UNCHANGED <<previewFresh, approvalValid, lockValid>>

AuthorizePrepare ==
    /\ state = "LOCAL_VALIDATED"
    /\ state' = "PREPARE_AUTHORIZED"
    /\ UNCHANGED <<previewFresh, approvalValid, lockValid>>

GeneratePreview ==
    /\ state = "PREPARE_AUTHORIZED"
    /\ state' = "PREVIEW_READY"
    /\ previewFresh' = TRUE
    /\ UNCHANGED <<approvalValid, lockValid>>

GrantApproval ==
    /\ state = "PREVIEW_READY"
    /\ previewFresh = TRUE
    /\ approvalValid' = TRUE
    /\ UNCHANGED <<state, previewFresh, lockValid>>

ExpirePreviewOrApproval ==
    /\ state \in {"PREVIEW_READY", "PREPARE_AUTHORIZED"}
    /\ previewFresh' = FALSE
    /\ approvalValid' = FALSE
    /\ UNCHANGED <<state, lockValid>>

AuthorizeApply ==
    /\ state \in {"PREVIEW_READY", "LOCAL_VALIDATED"}
    /\ IF EnforceApplyGuards
       THEN state = "PREVIEW_READY" /\ previewFresh = TRUE /\ approvalValid = TRUE /\ lockValid = TRUE
       ELSE TRUE
    /\ state' = "APPLY_AUTHORIZED"
    /\ UNCHANGED <<previewFresh, approvalValid, lockValid>>

Execute ==
    /\ state = "APPLY_AUTHORIZED"
    /\ state' = "EXECUTING"
    /\ UNCHANGED <<previewFresh, approvalValid, lockValid>>

Observe ==
    /\ state = "EXECUTING"
    /\ state' = "OBSERVED"
    /\ UNCHANGED <<previewFresh, approvalValid, lockValid>>

Verify ==
    /\ state = "OBSERVED"
    /\ state' = "VERIFIED"
    /\ UNCHANGED <<previewFresh, approvalValid, lockValid>>

CompleteEvidence ==
    /\ state = "VERIFIED"
    /\ state' = "EVIDENCE_COMPLETE"
    /\ UNCHANGED <<previewFresh, approvalValid, lockValid>>

Block ==
    /\ state \notin {"EVIDENCE_COMPLETE", "BLOCKED"}
    /\ state' = "BLOCKED"
    /\ UNCHANGED <<previewFresh, approvalValid, lockValid>>

Next ==
    \/ Route \/ Plan \/ LocalValidate \/ AuthorizePrepare \/ GeneratePreview
    \/ GrantApproval \/ ExpirePreviewOrApproval \/ AuthorizeApply
    \/ Execute \/ Observe \/ Verify \/ CompleteEvidence \/ Block

Spec == Init /\ [][Next]_vars

ApplyRequiresFreshPreviewAndApproval ==
    (state \in {"APPLY_AUTHORIZED", "EXECUTING", "OBSERVED", "VERIFIED", "EVIDENCE_COMPLETE"})
        => (previewFresh = TRUE /\ approvalValid = TRUE /\ lockValid = TRUE)

\* Vacuity floor (v23-audit-remediation REQ-024): the baseline must reach at least
\* this many distinct states. Checked by run-formal-gate.mjs via cfg POSTCONDITION;
\* must equal mapping.json min_distinct_states (80% of the measured count).
MinStatesReached == TLCGet("stats").distinct >= 12
================================================================================
