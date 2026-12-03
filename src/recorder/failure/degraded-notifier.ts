/**
 * Tells the student recording is degraded.
 *
 * As in VS Code, one dismissible warning when recording becomes degraded (decided for 7.7,
 * 2026-12-02). VS Code's reads "Disk full — Provenance recording is degraded. Free space and
 * restart VS Code."; here the student reloads the page instead. Shown once per page, however
 * many sessions degrade.
 */

import type { DegradeReason } from './disk-full-handler';

export function degradedMessage(reason: DegradeReason): string {
  return reason === 'disk_full'
    ? 'Disk full — Provenance recording is degraded. Free space, then reload the page.'
    : 'Provenance cannot save its log — recording is degraded. Reload the page once the ' +
        'Jupyter server is reachable again.';
}

/** Calls `show` with the message the first time only. */
export function degradedNotifier(show: (message: string) => void): (reason: DegradeReason) => void {
  let shown = false;
  return (reason) => {
    if (shown) return;
    shown = true;
    show(degradedMessage(reason));
  };
}
