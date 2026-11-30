import { PRESETS, findPreset } from './notification-presets';
import { draftProblems, toDraft } from './notifications.models';

describe('PRESETS', () => {
  it('have unique ids', () => {
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
  });

  it('all pass the same copy rules as the server', () => {
    for (const p of PRESETS) {
      const d = toDraft(p);
      if (p.segment) d.segment = { ...d.segment, ...p.segment };
      expect({ id: p.id, problems: draftProblems(d) }).toEqual({ id: p.id, problems: [] });
    }
  });

  it('are found by id', () => {
    expect(findPreset('preset:miss-you')?.segment).toEqual({
      behaviour: 'inactive_days',
      value: 14,
    });
    expect(findPreset('nope')).toBeUndefined();
    expect(findPreset(null)).toBeUndefined();
  });
});
