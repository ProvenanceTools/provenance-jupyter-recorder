/**
 * Pure terminal.* payloads.
 *
 * Only `terminal.open` (decided for 8.1, 2026-12-02). JupyterLab terminals have no shell
 * integration, so, as VS Code does when shell integration is missing, `shell_integration` is
 * false and no `terminal.command` is recorded: the gap is recorded, not guessed at.
 */

import type { TerminalOpenPayload } from '../../core/index';

export function terminalOpenPayload(terminalId: string, shell: string): TerminalOpenPayload {
  return { terminal_id: terminalId, shell, shell_integration: false };
}
