import { describe, expect, it } from 'vitest';
import { initialShellModel } from '../src/model';

describe('initialShellModel defaultOpen', () => {
  it('seeds configured surfaces as open', () => {
    const state = initialShellModel({
      defaultOpen: [{ id: 'sidebar', exclusive: 'left' }],
    });
    expect(state.surfaces['sidebar']).toEqual({
      open: true,
      exclusive: 'left',
      focusRequest: 0,
    });
  });

  it('keeps first surface when multiple entries share an exclusive tag', () => {
    const state = initialShellModel({
      defaultOpen: [
        { id: 'sidebar', exclusive: 'left' },
        { id: 'search', exclusive: 'left' },
        { id: 'comments', exclusive: 'right' },
      ],
    });
    expect(state.surfaces['sidebar']?.open).toBe(true);
    expect(state.surfaces['search']).toBeUndefined();
    expect(state.surfaces['comments']?.open).toBe(true);
  });
});
