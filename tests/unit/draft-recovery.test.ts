import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultRules } from '../../src/lib/issuance/engine';
import { newDesign } from '../../src/lib/studio/project';
import { empty, forgetPendingRules, recoverRules, rememberRules } from '../../src/lib/studio/store';

describe('pending pack rules in the current tab', () => {
  const draft = { rules: { ...defaultRules(), name: 'Orbit' }, included: ['starter'] };
  const snapshot = { data: empty(), version: 7 };
  beforeEach(() => {
    const entries = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => entries.set(key, value),
      removeItem: (key: string) => entries.delete(key),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps a pending edit through repeated reloads until the save completes', () => {
    expect(rememberRules(draft, 7)).toBe(true);
    expect(recoverRules(snapshot, [])).toEqual(draft);
    expect(recoverRules(snapshot, [])).toEqual(draft);
    forgetPendingRules();
    expect(recoverRules(snapshot, [])).toBeUndefined();
  });

  it('accepts only the immediately preceding write from this tab', () => {
    rememberRules(draft, 6, 'mine');
    expect(recoverRules({ ...snapshot, writeId: 'mine' }, [])).toEqual(draft);
    expect(recoverRules({ ...snapshot, writeId: 'other' }, [])).toBeUndefined();
    expect(recoverRules({ ...snapshot, writeId: 'mine' }, [])).toBeUndefined();
    rememberRules(draft, 5, 'mine');
    expect(recoverRules({ ...snapshot, writeId: 'mine' }, [])).toBeUndefined();
  });

  it('remaps the default project if its very first save was interrupted', () => {
    const project = newDesign();
    rememberRules(draft, 0, undefined, 'starter');
    expect(recoverRules(undefined, [project])?.included).toEqual([project.id]);
  });

  it('discards a stale value if the latest edit exceeds the storage quota', () => {
    rememberRules(draft, 7);
    sessionStorage.setItem = () => {
      throw new Error('quota');
    };
    expect(rememberRules({ ...draft, included: [] }, 7)).toBe(false);
    expect(recoverRules(snapshot, [])).toBeUndefined();
  });
});
