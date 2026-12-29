# verify-sdd evidence

Recorded after an end-to-end run of Launch, Doctor, Drive, Evidence, and Cleanup across `smoke`, `journey`, and `failure-recovery`.

- Commit: 714ee04ed
- Date: 2026-12-29
- Node: v22.24.0
- Launch: created a temporary sample project and installed `skills/sdd/` into the four host skill directories
- Doctor: installed Cursor `SKILL.md` still states human-only `Approval: Approved`
- Drive (`smoke`): `node .cursor/skills/verify-sdd/drive.mjs smoke` — Exit status: 0, fail 0
- Drive (`journey`): `node .cursor/skills/verify-sdd/drive.mjs journey` — Exit status: 0, fail 0 (live interactive host journeys: `not-run`)
- Drive (`failure-recovery`): `node .cursor/skills/verify-sdd/drive.mjs failure-recovery` — Exit status: 0, fail 0
- Drive (`all`): `node .cursor/skills/verify-sdd/drive.mjs all` — Exit status: 0, fail 0
- Cleanup: temporary sample-project directories were removed; `reports/verify-sdd/evidence.md` remains
