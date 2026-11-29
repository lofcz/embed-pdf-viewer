import { definePlugin } from '@embedpdf/core';

import { ShellToken, type ShellConfig } from './contract';
import { createShellController } from './controller';
import { initialShellModel } from './model';

/**
 * The shell plugin: which surfaces (panels, modals, overlays) and menus are
 * open. Document-scoped, so each document keeps its own panels and switching
 * tabs restores them. The app renders the surfaces; the shell only stores
 * their state.
 *
 * `defaultOpen` seeds surfaces that should start open on a new document
 * (v2 `SidebarSchema.defaultOpen` — first-wins per exclusivity tag).
 */
export const shellPlugin = (config: ShellConfig = {}) =>
  definePlugin({
    id: 'shell',
    scope: 'document',
    token: ShellToken,
    state: () => initialShellModel(config),
    create: createShellController,
  });
