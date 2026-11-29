/**
 * Per-task field validation — the awk script's `finish()` function,
 * reproduced 1:1 (message text included) for shell-equivalent failures.
 */

import { isJsonObject } from "./json-object.js";
import { verifyEvidenceBundle } from "./evidence-bundle.js";
import { hasAnyFileMentioning, hasQualityGateVerdictPass, qualityGateReportsFor, type ReportLookup } from "./report-lookup.js";
import { guardedExists, guardedExistsNonEmpty, guardedRead } from "../path-guard.js";
import type { SddRoot } from "../root.js";
import {
  isRisk,
  STATUS_VALUES,
  type Approval,
  type Status,
  type TaskDraft,
  type TaskEntry,
  type TaskFailure,
} from "./task-types.js";
import { isApprovedValue } from "../../../../plugins/sdd-quality-loop/scripts/v2/v2-readonly-core.ts";

// Approval validity uses the single grammar `isApprovedValue` (#830), the same
// function the gate, the planner and the soft guard use (v23-audit-remediation
// REQ-013 / M8). The strict `Approved (<id> <ISO8601>)` shape is only needed to
// extract a named approver (critical-risk Done checks); failing to extract an
// id never changes whether the line is an approval.
// `approvalAnnotation` keeps its WFI-042 meaning: only the strict named form is echoed.
const APPROVED_ANNOTATION_PATTERN = /^Approved \(([^ )]+ \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)\)$/;
const APPROVER_ID_PATTERN = /^Approved \(([^ )]+) \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\)$/;

/** Extracts the `Approved (<id> <ISO-8601>)` approver id, or "" if the shape does not match. */
function approverId(value: string): string {
  const match = APPROVER_ID_PATTERN.exec(value);
  return match?.[1] ?? "";
}

function isApproval(value: string): value is Exclude<Approval, "Draft"> {
  return isApprovedValue(value);
}

/** Finishes validating one task's accumulated fields, appending to `failures`/`tasks`. */
export function finishTask(
  draft: TaskDraft,
  root: SddRoot,
  feature: string,
  tasksDir: string,
  reportsDir: string,
  implReportsDir: string,
  failures: TaskFailure[],
  tasks: TaskEntry[],
  reportLookup?: ReportLookup,
  profile: "full" | "lite" = "full",
): void {
  const taskId = draft.id;
  const fail = (rule: string, message: string): void => {
    failures.push({ taskId, rule, message });
  };

  let approval: Approval | undefined;
  if (draft.approval === "") {
    fail("approval-missing", `${taskId} has no Approval line`);
  } else if (!isApproval(draft.approval) && draft.approval !== "Draft") {
    fail("approval-invalid", `${taskId} has invalid Approval: ${draft.approval}`);
  } else {
    approval = draft.approval;
  }
  const isApproved = isApproval(draft.approval);
  if (profile === "lite" && (draft.risk === "high" || draft.risk === "critical")) {
    fail("lite-full-upgrade-required", `${taskId} declares ${draft.risk} risk; Full workflow validation is required`);
  }

  let status: Status | undefined;
  if (draft.status === "") {
    fail("status-missing", `${taskId} has no Status line`);
  } else if (!STATUS_VALUES.some(value => value === draft.status)) {
    fail("status-invalid", `${taskId} has invalid Status: ${draft.status}`);
  } else {
    status = STATUS_VALUES.find(value => value === draft.status);
  }

  if (
    status !== undefined &&
    (status === "In Progress" || status === "Implementation Complete" || status === "Done") &&
    !isApproved
  ) {
    fail("approval-required", `${taskId} is '${status}' without Approval: Approved`);
  }

  if (status === "Done" && profile === "full") {
    validateDoneEvidence(root, feature, taskId, draft.risk, tasksDir, reportsDir, fail, reportLookup);
  }

  if (status === "Implementation Complete" || (status === "Done" && profile === "lite")) {
    if (!(reportLookup?.hasAnyFileMentioning ?? hasAnyFileMentioning)(root, implReportsDir, taskId)) {
      fail(
        "impl-complete-report-missing",
        `${taskId} is Implementation Complete but no implementation report in ${implReportsDir} mentions it`,
      );
    }
  }

  if (status === "Done" && profile === "lite" &&
      !(reportLookup?.hasQualityGateVerdictPass ?? hasQualityGateVerdictPass)(root, reportsDir, taskId, feature)) {
    fail("done-quality-gate-verdict-fail", `${taskId} is Done but no quality-gate report for feature ${feature} in ${reportsDir} mentions it with VERDICT: PASS`);
  }

  let blockersNonEmpty = false;
  if (status === "Blocked") {
    if (draft.blockersContent === "") {
      fail(
        "blocked-no-blockers",
        `${taskId} is Blocked but ### Blockers section has no content (not None or empty)`,
      );
    } else {
      blockersNonEmpty = true;
    }
  } else {
    blockersNonEmpty = draft.blockersContent !== "";
  }

  if (profile === "full" && status === "Done" && draft.risk === "critical") {
    validateCriticalTwoPersonApproval(taskId, draft, fail);
  }

  if (status !== undefined && approval !== undefined) {
    tasks.push(buildTaskEntry(taskId, draft, approval, status, blockersNonEmpty));
  }
}

/** Reproduces the awk `finish()` function's `status == "Done"` block: evidence bundle + contract + quality-gate report checks. */
function validateDoneEvidence(
  root: SddRoot,
  feature: string,
  taskId: string,
  taskRisk: string,
  tasksDir: string,
  reportsDir: string,
  fail: (rule: string, message: string) => void,
  reportLookup?: ReportLookup,
): void {
  const isV2CoreFeature = guardedExists(root, `${tasksDir}/.spec-baseline.json`);
  const bundleRelPath = `${tasksDir}/verification/${taskId}.evidence.json`;
  const contractRelPath = `${tasksDir}/verification/${taskId}.contract.json`;

  // SDD Core v2 (ADR-0051) replaces v1 signed evidence bundles/contracts with
  // `.spec-baseline.json` + deterministic `run-sdd-gate.mjs` execution artifacts
  // and independent G1-G5 quality-gate reports. Only enforce legacy v1 evidence
  // artifacts on non-v2 features (#798).
  if (!isV2CoreFeature) {
    if (!guardedExists(root, bundleRelPath)) {
      fail(
        "done-evidence-missing",
        `${taskId} is Done but verification/${taskId}.evidence.json does not exist in ${tasksDir}`,
      );
    } else {
      const bundleFailures = verifyEvidenceBundle(root, bundleRelPath, taskId);
      if (bundleFailures.length > 0) {
        fail("done-evidence-invalid", `${taskId} evidence bundle failed validation: ${bundleRelPath}`);
      }
    }

    if (!guardedExists(root, contractRelPath)) {
      fail(
        "done-contract-missing",
        `${taskId} is Done but verification/${taskId}.contract.json does not exist in ${tasksDir}`,
      );
    } else if (!guardedExistsNonEmpty(root, contractRelPath)) {
      fail(
        "done-contract-empty",
        `${taskId} is Done but verification/${taskId}.contract.json is empty in ${tasksDir}`,
      );
    } else {
      const contractRead = guardedRead(root, contractRelPath);
      let contractTaskIdMatches = false;
      let contractRisk = "";
      if (contractRead.ok) {
        try {
          const parsed: unknown = JSON.parse(contractRead.data.contents);
          if (isJsonObject(parsed)) {
            contractTaskIdMatches = parsed.task_id === taskId;
            contractRisk = typeof parsed.risk === "string" ? parsed.risk.trim().toLowerCase() : "";
          }
        } catch {
          contractTaskIdMatches = false;
        }
      }
      if (!contractTaskIdMatches) {
        fail(
          "done-contract-task-id-mismatch",
          `${taskId} is Done but verification/${taskId}.contract.json has mismatched task_id`,
        );
      }
      if (contractTaskIdMatches && contractRisk !== "" && taskRisk !== "" && contractRisk !== taskRisk) {
        fail(
          "contract-risk-mismatch",
          `${taskId} contract risk '${contractRisk}' does not match tasks.md risk '${taskRisk}'`,
        );
      }
    }
  }

  const qgMatches = (reportLookup?.qualityGateReportsFor ?? qualityGateReportsFor)(root, reportsDir, taskId, feature);
  if (qgMatches.length === 0) {
    fail(
      "done-quality-gate-report-missing",
      `${taskId} is Done but no quality-gate report for feature ${feature} in ${reportsDir} mentions it`,
    );
  } else if (!(reportLookup?.hasQualityGateVerdictPass ?? hasQualityGateVerdictPass)(root, reportsDir, taskId, feature)) {
    fail(
      "done-quality-gate-verdict-fail",
      `${taskId} is Done but quality-gate report does not contain VERDICT: PASS: ${qgMatches[0]}`,
    );
  }
}

/** Reproduces the awk `finish()` function's critical-Done two-person-approval block. */
function validateCriticalTwoPersonApproval(
  taskId: string,
  draft: TaskDraft,
  fail: (rule: string, message: string) => void,
): void {
  const primId = approverId(draft.approval);
  const secId = approverId(draft.second);

  if (primId === "") {
    fail(
      "critical-primary-approver-missing",
      `${taskId} is critical Done but primary Approval lacks a named approver (need 'Approved (<id> <ISO>)')`,
    );
  }
  if (primId.toLowerCase() === "sudo") {
    fail(
      "critical-primary-approver-sudo",
      `${taskId} is critical Done but primary approver is 'sudo'; critical requires a named human approver`,
    );
  }
  if (draft.second === "" || secId === "") {
    fail(
      "critical-second-approval-missing",
      `${taskId} is critical Done but Second Approval is missing or not a named 'Approved (<id> <ISO>)'`,
    );
  }
  if (secId.toLowerCase() === "sudo") {
    fail(
      "critical-second-approver-sudo",
      `${taskId} is critical Done but Second Approval approver is 'sudo'; critical requires a named human second approver`,
    );
  }
  if (primId !== "" && primId.toLowerCase() === secId.toLowerCase()) {
    fail(
      "critical-same-approver",
      `${taskId} is critical Done but both approvals are by the same approver '${primId}'; two distinct approvers required`,
    );
  }
}

function buildTaskEntry(
  taskId: string,
  draft: TaskDraft,
  approval: Approval,
  status: Status,
  blockersNonEmpty: boolean,
): TaskEntry {
  const entry: TaskEntry = {
    id: taskId,
    approval,
    status,
    blockersNonEmpty,
  };
  const annotationMatch = APPROVED_ANNOTATION_PATTERN.exec(draft.approval);
  if (annotationMatch?.[1] !== undefined) {
    entry.approvalAnnotation = annotationMatch[1];
  }
  if (draft.risk !== "" && isRisk(draft.risk)) {
    entry.risk = draft.risk;
  }
  if (draft.second !== "") {
    entry.secondApproval = draft.second;
  }
  return entry;
}
