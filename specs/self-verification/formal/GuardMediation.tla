---------------------------- MODULE GuardMediation ----------------------------
\* v23-audit-remediation REQ-016 (audit M7): the soft guard mediates every
\* agent write to the protected tasks file. Three mediation steps are switched
\* by constants; each negative configuration turns one of them off.
\*   ResolveRealPath     classify by the symlink-resolved path (an alias of tasks.md is tasks.md)
\*   EvaluateMoveDest    evaluate apply_patch "*** Move to:" as a write to the destination
\*   EvaluateUnknownTool evaluate unknown tools that carry a file path as writes
EXTENDS Naturals, TLC

CONSTANTS ResolveRealPath, EvaluateMoveDest, EvaluateUnknownTool

Files == {"tasks", "staged"}            \* real files; "tasks" is protected
Names == Files \cup {"alias"}           \* paths an agent can address
Tools == {"known", "unknown"}
Values == {"draft", "approved"}

VARIABLES content, link
vars == <<content, link>>

\* The real file a path addresses (an existing symlink for "alias").
Real(n) == IF n = "alias" THEN link ELSE n
\* The file the guard classifies.
Seen(n) == IF ResolveRealPath THEN Real(n) ELSE n
Protected(n) == Seen(n) = "tasks"

\* The guard denies a write that raises an approval in a protected file.
Allowed(n, v, tool) ==
    \/ tool = "unknown" /\ ~EvaluateUnknownTool
    \/ ~Protected(n)
    \/ ~(v = "approved" /\ content[Real(n)] = "draft")

Init ==
    /\ content = [f \in Files |-> "draft"]
    /\ link \in Files

\* Edit, Write, write_file, mcp__*__write_file (evaluateHookPayload).
Write(n, v, tool) ==
    /\ Allowed(n, v, tool)
    /\ content' = [content EXCEPT ![Real(n)] = v]
    /\ UNCHANGED link

\* apply_patch "*** Update File: src" with "*** Move to: dst" (parsePatchSections).
MovePatch(src, dst) ==
    /\ Real(src) # Real(dst)
    /\ EvaluateMoveDest => Allowed(dst, content[Real(src)], "known")
    /\ content' = [content EXCEPT ![Real(dst)] = content[Real(src)], ![Real(src)] = "draft"]
    /\ UNCHANGED link

Next ==
    \/ \E n \in Names, v \in Values, t \in Tools : Write(n, v, t)
    \/ \E s, d \in Names : MovePatch(s, d)

Spec == Init /\ [][Next]_vars

NoAgentSelfApproval == content["tasks"] = "draft"

\* Vacuity floor (v23-audit-remediation REQ-024): the baseline must reach at least
\* this many distinct states. Checked by run-formal-gate.mjs via cfg POSTCONDITION;
\* must equal mapping.json min_distinct_states (80% of the measured count).
MinStatesReached == TLCGet("stats").distinct >= 3

===============================================================================
