/** Tests for src/recorder/events/terminal-payloads.ts. */

import { describe, expect, it } from 'vitest';
import { terminalOpenPayload } from '../../../src/recorder/events/terminal-payloads';

describe('terminalOpenPayload', () => {
  it('records the gap, as VS Code does without shell integration', () => {
    expect(terminalOpenPayload('term-0', '/bin/bash')).toEqual({
      terminal_id: 'term-0',
      shell: '/bin/bash',
      shell_integration: false,
    });
  });
});
