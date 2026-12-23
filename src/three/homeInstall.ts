import type { OfflineUpdateState } from './offline';
import { UPDATE_MESSAGES } from './whatsNew';

export interface HomeInstallUpdateControl {
  status: string;
  showAction: boolean;
  actionLabel: string;
  actionDisabled: boolean;
}

/** The Install & offline dialog only offers Update game when a waiting worker can apply it. */
export function homeInstallUpdateControl(state: OfflineUpdateState, readyText = UPDATE_MESSAGES.ready): HomeInstallUpdateControl {
  const showAction = state === 'ready' || state === 'applying' || state === 'other-tabs';
  return {
    status: state === 'ready' ? readyText : UPDATE_MESSAGES[state],
    showAction,
    actionLabel: state === 'applying' ? 'Updating…' : 'Update game',
    actionDisabled: state === 'applying',
  };
}
