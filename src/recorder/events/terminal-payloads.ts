/**
 * Pure terminal.* payloads, as VS Code's terminal wiring builds them.
 *
 * JupyterLab terminals have no shell integration of their own; the server adds it to bash
 * terminals (`provjup/terminals/`, decided 2026-12-31). `shell_integration` says whether a
 * terminal has it, so a terminal without it records the gap, as VS Code does, and its commands
 * are never guessed at.
 */

import type { TerminalCommandPayload, TerminalOpenPayload } from '../../core/index';

export function terminalOpenPayload(
  terminalId: string,
  shell: string,
  shellIntegration = false,
): TerminalOpenPayload {
  return { terminal_id: terminalId, shell, shell_integration: shellIntegration };
}

/** `command` is `''` when the shell could not say what ran, as in VS Code. */
export function terminalCommandPayload(
  terminalId: string,
  command: string,
  exitCode: number,
): TerminalCommandPayload {
  return { terminal_id: terminalId, command, exit_code: exitCode };
}
