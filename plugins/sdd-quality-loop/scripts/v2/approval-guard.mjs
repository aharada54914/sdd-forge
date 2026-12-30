// ADR-0057: deterrents for the tap-to-approve flow. They are heuristics, not proof.
const SHELL_TOOLS = new Set(['bash', 'shell', 'exec_command', 'exec', 'run_shell_command', 'run_command']);
// Tools whose input can come back to the session as a new prompt.
const RELAY_TOOL_RE = /^(task|agent|monitor|sendmessage|send_later|schedulewakeup|croncreate|remotetrigger|create_trigger|update_trigger|fire_trigger)$|__(send_message|send_later|create_trigger|update_trigger|fire_trigger)$/;
const APPROVAL_LINE_IN_TEXT_RE = /SDD承認\s+[A-Za-z0-9._-]+\/T-\d+\s+rev:[0-9a-f]{8}/;
const APPROVAL_FIELD_RE = /(Approval|Domain-Model-Status):?[\s\S]{0,40}Approved/;
const APPROVAL_FILE_RE = /tasks\.md|context-map\.md/;
const SHELL_WRITE_RE = /\b(sed|perl)\b[^|;&]*\s-[a-zA-Z]*i|>\s*["']?[^\s"'|;&]*(tasks|context-map)\.md|\btee\b|\b(Set|Add)-Content\b|\bOut-File\b|write_text|writeFile|\b(mv|cp)\b/;

const RELAY_MSG =
  'SDD ソフトガード: 承認の1行を、予約・送信・サブエージェント経由で会話に戻すことはできません。人が承認ページから送ってください。\n' +
  '[EN] SDD soft guard: agents cannot send or schedule an approval line. Only the person sends it from the approval page.';

function shellCommandText(toolInput) {
  const command = toolInput.command ?? toolInput.cmd ?? toolInput.script ?? '';
  return Array.isArray(command) ? command.join(' ') : String(command);
}

export function approvalFlowViolation(toolName, toolInput, messages) {
  if (RELAY_TOOL_RE.test(toolName) && APPROVAL_LINE_IN_TEXT_RE.test(JSON.stringify(toolInput))) {
    return RELAY_MSG;
  }
  if (!SHELL_TOOLS.has(toolName)) return null;
  const command = shellCommandText(toolInput);
  if (APPROVAL_FIELD_RE.test(command) && APPROVAL_FILE_RE.test(command) && SHELL_WRITE_RE.test(command)) {
    return command.includes('context-map.md') ? messages.domain : messages.approval;
  }
  return null;
}
