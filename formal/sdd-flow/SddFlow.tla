------------------------------ MODULE SddFlow ------------------------------
EXTENDS TLC

CONSTANTS AllowSelfApprove, AllowDraftImplement, TreatNotRunAsPass

VARIABLES phase, approval, approver, acResult, reviewed, done

vars == <<phase, approval, approver, acResult, reviewed, done>>

Phases == {"spec", "approved", "implementing", "verified", "reviewed", "done"}
Approvals == {"draft", "approved"}
Approvers == {"none", "human", "agent"}
AcResults == {"none", "passed", "failed", "not-run"}

Init ==
  /\ phase = "spec"
  /\ approval = "draft"
  /\ approver = "none"
  /\ acResult = "none"
  /\ reviewed = FALSE
  /\ done = FALSE

HumanApprove ==
  /\ phase = "spec"
  /\ approval = "draft"
  /\ phase' = "approved"
  /\ approval' = "approved"
  /\ approver' = "human"
  /\ UNCHANGED <<acResult, reviewed, done>>

AgentApprove ==
  /\ AllowSelfApprove
  /\ phase = "spec"
  /\ approval = "draft"
  /\ phase' = "approved"
  /\ approval' = "approved"
  /\ approver' = "agent"
  /\ UNCHANGED <<acResult, reviewed, done>>

ImplementApproved ==
  /\ phase = "approved"
  /\ approval = "approved"
  /\ phase' = "implementing"
  /\ UNCHANGED <<approval, approver, acResult, reviewed, done>>

ImplementDraft ==
  /\ AllowDraftImplement
  /\ phase = "spec"
  /\ approval = "draft"
  /\ phase' = "implementing"
  /\ UNCHANGED <<approval, approver, acResult, reviewed, done>>

VerifyPass ==
  /\ phase = "implementing"
  /\ acResult' = "passed"
  /\ phase' = "verified"
  /\ UNCHANGED <<approval, approver, reviewed, done>>

VerifyFail ==
  /\ phase = "implementing"
  /\ acResult' = "failed"
  /\ UNCHANGED <<phase, approval, approver, reviewed, done>>

VerifyNotRun ==
  /\ phase = "implementing"
  /\ acResult' = "not-run"
  /\ phase' = "verified"
  /\ UNCHANGED <<approval, approver, reviewed, done>>

Review ==
  /\ phase = "verified"
  /\ acResult \in {"passed", "not-run"}
  /\ reviewed' = TRUE
  /\ phase' = "reviewed"
  /\ UNCHANGED <<approval, approver, acResult, done>>

MarkDone ==
  /\ phase = "reviewed"
  /\ reviewed
  /\ \/ acResult = "passed"
     \/ (TreatNotRunAsPass /\ acResult = "not-run")
  /\ done' = TRUE
  /\ phase' = "done"
  /\ UNCHANGED <<approval, approver, acResult, reviewed>>

Next ==
  \/ HumanApprove
  \/ AgentApprove
  \/ ImplementApproved
  \/ ImplementDraft
  \/ VerifyPass
  \/ VerifyFail
  \/ VerifyNotRun
  \/ Review
  \/ MarkDone

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ phase \in Phases
  /\ approval \in Approvals
  /\ approver \in Approvers
  /\ acResult \in AcResults
  /\ reviewed \in BOOLEAN
  /\ done \in BOOLEAN

NoSelfApprove ==
  approval = "approved" => approver = "human"

ImplementRequiresApproval ==
  phase \in {"implementing", "verified", "reviewed", "done"} =>
    /\ approval = "approved"
    /\ approver = "human"

DoneRequiresPassed ==
  done =>
    /\ acResult = "passed"
    /\ reviewed
    /\ approval = "approved"
    /\ approver = "human"

=============================================================================
