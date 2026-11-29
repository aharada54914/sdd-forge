--------------------------- MODULE ConceptTestLifecycle ---------------------------
EXTENDS Naturals, TLC
CONSTANT EnforceDecisionAndV1Guard

Proposals == {"FITS_EXISTING_CONCEPTS", "NEW_CONCEPT_CANDIDATE", "RESPONSIBILITY_CONFLICT", "REQUIRES_HUMAN_DECISION"}
Decisions == {"none", "proceed", "defer-to-domain-update", "rejected"}
Outcomes == {"PENDING", "SKIP", "CONTINUE", "DEFER", "REJECT", "BLOCK"}

VARIABLES hasDomain, proposal, decision, decisionFresh, v1Residue, outcome
vars == <<hasDomain, proposal, decision, decisionFresh, v1Residue, outcome>>

Init ==
    /\ hasDomain \in {TRUE, FALSE}
    /\ proposal \in Proposals
    /\ decision = "none"
    /\ decisionFresh = FALSE
    /\ v1Residue \in {TRUE, FALSE}
    /\ outcome = "PENDING"

RecordDecision(d) ==
    /\ outcome = "PENDING"
    /\ hasDomain = TRUE
    /\ proposal /= "FITS_EXISTING_CONCEPTS"
    /\ d \in {"proceed", "defer-to-domain-update", "rejected"}
    /\ decision' = d
    /\ decisionFresh' = TRUE
    /\ UNCHANGED <<hasDomain, proposal, v1Residue, outcome>>

ModifyProposal ==
    /\ outcome = "PENDING"
    /\ decisionFresh' = FALSE
    /\ UNCHANGED <<hasDomain, proposal, decision, v1Residue, outcome>>

Evaluate ==
    /\ outcome = "PENDING"
    /\ outcome' =
        IF ~hasDomain THEN "SKIP"
        ELSE IF EnforceDecisionAndV1Guard /\ v1Residue THEN "BLOCK"
        ELSE IF proposal = "FITS_EXISTING_CONCEPTS" THEN
            IF EnforceDecisionAndV1Guard /\ decision /= "none" THEN "BLOCK" ELSE "CONTINUE"
        ELSE IF ~EnforceDecisionAndV1Guard THEN "CONTINUE"
        ELSE IF decision = "none" \/ ~decisionFresh THEN "BLOCK"
        ELSE IF decision = "proceed" THEN "CONTINUE"
        ELSE IF decision = "defer-to-domain-update" THEN "DEFER"
        ELSE "REJECT"
    /\ UNCHANGED <<hasDomain, proposal, decision, decisionFresh, v1Residue>>

Next ==
    \/ (\E d \in {"proceed", "defer-to-domain-update", "rejected"}: RecordDecision(d))
    \/ ModifyProposal
    \/ Evaluate

Spec == Init /\ [][Next]_vars

NonFitsRequiresFreshProceed ==
    (outcome = "CONTINUE" /\ hasDomain = TRUE /\ proposal /= "FITS_EXISTING_CONCEPTS")
        => (decision = "proceed" /\ decisionFresh = TRUE)

V1ResidueNeverContinues ==
    (v1Residue = TRUE /\ hasDomain = TRUE) => (outcome /= "CONTINUE")

\* Vacuity floor (v23-audit-remediation REQ-024): the baseline must reach at least
\* this many distinct states. Checked by run-formal-gate.mjs via cfg POSTCONDITION;
\* must equal mapping.json min_distinct_states (80% of the measured count).
MinStatesReached == TLCGet("stats").distinct >= 83
=====================================================================================
