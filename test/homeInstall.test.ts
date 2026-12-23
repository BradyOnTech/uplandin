import { describe, expect, it } from 'vitest';
import type { OfflineUpdateState } from '../src/three/offline';
import { homeInstallUpdateControl } from '../src/three/homeInstall';
import { UPDATE_MESSAGES } from '../src/three/whatsNew';

describe('Home Install & offline update action', () => {
  it('offers Update game only for a ready, applying or other-tabs waiting update', () => {
    expect(homeInstallUpdateControl('ready')).toEqual({
      status: UPDATE_MESSAGES.ready, showAction: true, actionLabel: 'Update game', actionDisabled: false,
    });
    expect(homeInstallUpdateControl('ready', 'Build abc12345 is ready.')).toEqual({
      status: 'Build abc12345 is ready.', showAction: true, actionLabel: 'Update game', actionDisabled: false,
    });
    expect(homeInstallUpdateControl('other-tabs')).toEqual({
      status: UPDATE_MESSAGES['other-tabs'], showAction: true, actionLabel: 'Update game', actionDisabled: false,
    });
    expect(homeInstallUpdateControl('applying')).toEqual({
      status: UPDATE_MESSAGES.applying, showAction: true, actionLabel: 'Updating…', actionDisabled: true,
    });
  });

  it('never shows a dead Update game action for failed, unsafe or idle state and keeps its live message', () => {
    for (const state of ['none', 'failed', 'unsafe'] as OfflineUpdateState[]) {
      const control = homeInstallUpdateControl(state);
      expect(control.showAction).toBe(false);
      expect(control.actionDisabled).toBe(false);
      expect(control.status).toBe(UPDATE_MESSAGES[state]);
    }
    expect(homeInstallUpdateControl('failed').status).toBe('The update could not finish. Reconnect and try again.');
    expect(homeInstallUpdateControl('unsafe').status).toBe('Finish your hunt before updating.');
  });
});
