#!/usr/bin/env python3
"""Resolve optional UI provider routing; stdin/stdout are transient JSON, no I/O APIs."""
import json
import sys


def validate(request):
    if not isinstance(request, dict) or request.get("schema") != "design-sync-request/v1":
        raise ValueError("expected design-sync-request/v1")
    for key in ("ui_app", "capability_resolved", "provider_available", "egress_permitted"):
        if type(request.get(key)) is not bool:
            raise ValueError(f"{key} must be boolean")
    if request.get("operation") not in ("pull", "upload"):
        raise ValueError("operation must be pull or upload")
    for key in ("feature", "session", "destination"):
        if not isinstance(request.get(key), str) or not request[key].strip():
            raise ValueError(f"{key} must be a nonempty string")
    if request.get("ds_profile") not in ("custom", "none"):
        raise ValueError("ds_profile must be custom or none")
    if "provider" in request and (
        not isinstance(request["provider"], str) or not request["provider"].strip()
    ):
        raise ValueError("provider must be a nonempty string")
    if "provider_capabilities" in request:
        caps = request["provider_capabilities"]
        if not isinstance(caps, dict):
            raise ValueError("provider_capabilities must be an object")
        for cap_key in ("pull_tokens", "push_mockup", "provider_review"):
            if cap_key in caps and type(caps[cap_key]) is not bool:
                raise ValueError(f"provider_capabilities.{cap_key} must be boolean")
    if request.get("setting") is not None and not isinstance(request["setting"], str):
        raise ValueError("setting must be a string or null")
    if request.get("response") not in (None, "grant", "decline"):
        raise ValueError("response must be grant, decline, or absent")
    if request.get("response") == "grant" and (
        not isinstance(request.get("party"), str) or not request["party"].strip()
    ):
        raise ValueError("an explicit grant must name its party")
    if not isinstance(request.get("records"), list):
        raise ValueError("records must be an oldest-first array")
    for record in request["records"]:
        if not isinstance(record, dict):
            raise ValueError("record must be an object")
        for key in ("feature", "session", "destination"):
            if not isinstance(record.get(key), str) or not record[key].strip():
                raise ValueError(f"record {key} must be a nonempty string")
        if record.get("decision") not in ("granted", "withdrawn", "not-permitted"):
            raise ValueError("record decision is invalid")
        if record.get("setting", "per-feature") not in ("standing", "per-feature", "off"):
            raise ValueError("record setting is invalid")


# Explicit round-trip mode & upload-consent tables (Wave 3 / #5 Design-Sync Consent).
CONSENT_SETTINGS = ("standing", "per-feature", "off")
CONSENT_RECORD_DECISIONS = ("granted", "withdrawn", "not-permitted")
CONSENT_ACTIONS = ("skip", "manual", "prompt", "proceed")


def derive_round_trip_mode(action, is_claude_design, capability_gaps):
    """Pure mapping from resolved action and provider capabilities to round-trip mode."""
    if action == "skip":
        return "skip"
    if action == "manual":
        return "manual"
    if is_claude_design:
        return "native-sync" if not capability_gaps else "partial-native"
    return "alternative-adapter"


def evaluate_upload_consent(setting, records, scope, response, party=None):
    """Pure precedence table for upload egress consent (setting x records x response).

    Returns (action, reason, audit_record_or_None).
    Precedence:
      1. setting == 'off' -> manual + audit('not-permitted')
      2. latest scoped record is 'not-permitted' (non-off) -> manual
      3. setting == 'standing' -> proceed (+ audit('granted') if not yet recorded for feature+destination)
      4. response == 'decline' -> manual
      5. response == 'grant' -> proceed + audit('granted')
      6. latest scoped record is 'granted' (per-feature) -> proceed
      7. otherwise -> prompt
    """
    def make_audit(value, audit_party=None):
        resolved_party = audit_party if audit_party is not None else (
            party if setting == "per-feature" else f"ds_upload_consent: {setting}"
        )
        return dict(scope, decision=value, setting=setting, party=resolved_party)

    if setting == "off":
        return ("manual", "uploads disabled", make_audit("not-permitted"))

    scoped_records = [
        record for record in records
        if all(record[key] == value for key, value in scope.items())
    ]
    latest = scoped_records[-1] if scoped_records else None

    if latest and latest["decision"] == "not-permitted" and latest.get("setting", "per-feature") != "off":
        return ("manual", "egress not permitted for this scope", None)
    if setting == "standing":
        recorded = any(
            record["feature"] == scope["feature"]
            and record["destination"] == scope["destination"]
            and record.get("setting") == "standing"
            and record["decision"] == "granted"
            for record in records
        )
        return ("proceed", "standing consent", None if recorded else make_audit("granted"))
    if response == "decline":
        return ("manual", "this attempt declined", None)
    if response == "grant":
        return ("proceed", "explicit consent", make_audit("granted"))
    if latest and latest["decision"] == "granted" and latest.get("setting", "per-feature") == "per-feature":
        return ("proceed", "current scope consent", None)
    return ("prompt", "current scope consent required", None)


def resolve(request):
    validate(request)
    setting = request.get("setting")
    if setting not in ("standing", "off"):
        setting = "per-feature"
    scope = {key: request[key] for key in ("feature", "session", "destination")}

    provider = request.get("provider", "claude-design")
    caps = request.get("provider_capabilities") or {}
    is_claude_design = provider == "claude-design"
    default_cap = is_claude_design
    normalized_caps = {
        "pull_tokens": caps.get("pull_tokens", default_cap),
        "push_mockup": caps.get("push_mockup", default_cap),
        "provider_review": caps.get("provider_review", default_cap),
    }
    capability_gaps = [k for k, v in normalized_caps.items() if not v]

    def decision(action, reason, audit=None):
        claude_connected = (
            is_claude_design
            and action == "proceed"
            and bool(request["provider_available"])
        )
        round_trip_mode = derive_round_trip_mode(action, is_claude_design, capability_gaps)
        return {
            "schema": "design-sync-decision/v1",
            "action": action,
            "reason": reason,
            "setting": setting,
            "audit": audit,
            "provider": provider,
            "claude_design_connected": claude_connected,
            "round_trip_mode": round_trip_mode,
            "capability_gaps": capability_gaps,
        }

    def audit(value, party=None):
        if party is None:
            party = request.get("party") if setting == "per-feature" else f"ds_upload_consent: {setting}"
        return dict(scope, decision=value, setting=setting, party=party)

    if not request["ui_app"] or request["ds_profile"] == "none":
        return decision("skip", "UI provider not applicable")
    if not request["capability_resolved"]:
        return decision("manual", "UI capability not resolved")
    if not request["egress_permitted"]:
        return decision("manual", "egress not permitted",
                        audit("not-permitted", "egress policy") if request["operation"] == "upload" else None)
    if request["operation"] == "pull":
        return decision("proceed", "applicable provider read") if request["provider_available"] else decision("manual", "design tools unavailable")
    if setting == "off":
        return decision("manual", "uploads disabled", audit("not-permitted"))
    if not request["provider_available"]:
        return decision("manual", "design tools unavailable")
    action, reason, audit_record = evaluate_upload_consent(
        setting,
        request["records"],
        scope,
        request.get("response"),
        request.get("party"),
    )
    return decision(action, reason, audit_record)


def main():
    try:
        result = resolve(json.load(sys.stdin))
    except (ValueError, TypeError) as error:
        print(f"design-sync: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
