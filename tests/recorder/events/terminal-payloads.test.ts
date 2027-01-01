/** Tests for src/recorder/events/terminal-payloads.ts. */

import { describe, expect, it } from 'vitest';
import {
  terminalCommandPayload,
  terminalOpenPayload,
} from '../../../src/recorder/events/terminal-payloads';

describe('terminalOpenPayload', () => {
  it('records the gap, as VS Code does without shell integration', () => {
    expect(terminalOpenPayload('term-0', '/bin/bash')).toEqual({
      terminal_id: 'term-0',
      shell: '/bin/bash',
      shell_integration: false,
    });
  });

  it('records shell integration when the server added it', () => {
    expect(terminalOpenPayload('term-0', '/bin/bash', true)).toMatchObject({
      shell_integration: true,
    });
  });
});

describe('terminalCommandPayload', () => {
  it('carries the command line and its exit code, as VS Code does', () => {
    expect(terminalCommandPayload('term-1', 'pytest -x', 1)).toEqual({
      terminal_id: 'term-1',
      command: 'pytest -x',
      exit_code: 1,
    });
  });
});
