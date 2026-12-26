// Regression for the race between a popup's fade-out and the focus its closer
// asks for. <Presence> keeps the popup — and the TVFocusGuideView traps in it —
// mounted for POPUP_OUT_MS (150 ms) after it closed, while every caller asks
// for focus back at 0 ms and 60 ms (focusSoon), or 50 ms later (the two
// REFOCUS_AFTER_HIDE_MS screens) plus those 60 ms: all before the trap is gone.
// Nothing asks again once the popup does go, so the focus is left to the native
// engine. Like PluginNav's `!inert`, a popup on its way out must let go of its
// traps (it already lets go of its keys — see usePresenceLeaving).
import React, {useState} from 'react';
import {act, create} from 'react-test-renderer';
import type {ReactTestInstance, ReactTestRenderer} from 'react-test-renderer';
import {POPUP_OUT_MS, Presence} from '../src/components/Motion';
import {applyAnimations} from '../src/core/motion';
import {ConfirmDialog} from '../src/components/ConfirmDialog';
import {FilterPanel} from '../src/search/FilterPanel';
import type {SearchFilter} from '../src/gen/media';

// The preset's own useKeplerBackHandler returns undefined from addEventListener
// and every popup removes its subscription on the way out.
jest.mock('@amazon-devices/react-native-kepler', () => {
  const actual = jest.requireActual('@amazon-devices/react-native-kepler');
  return new Proxy(actual, {
    get: (t, k) =>
      k === 'useKeplerBackHandler' ? () => ({addEventListener: () => ({remove: () => {}})}) : Reflect.get(t, k),
  });
});

const TRAPS = ['trapFocusUp', 'trapFocusDown', 'trapFocusLeft', 'trapFocusRight'];

function name(type: unknown): string {
  if (typeof type === 'string') {
    return type;
  }
  const t = type as {displayName?: string; name?: string};
  return t.displayName || t.name || '';
}

/** Is this node one of kepler's focus guides (its own props carry the traps)? */
function isGuide(n: ReactTestInstance): boolean {
  const p = n.props as Record<string, unknown>;
  return TRAPS.some(k => k in p);
}

/** The focus directions still trapped by a popup that is fading out. */
function trapped(tree: ReactTestRenderer): string[] {
  const out: string[] = [];
  for (const n of tree.root.findAll(isGuide)) {
    const p = n.props as Record<string, unknown>;
    const dirs = TRAPS.filter(k => p[k]).map(k => k.slice('trapFocus'.length).toLowerCase());
    if (dirs.length) {
      out.push(dirs.join('+'));
    }
  }
  return out;
}

function mounted(tree: ReactTestRenderer, component: string): number {
  return tree.root.findAll(n => name(n.type) === component).length;
}

const FILTERS: SearchFilter[] = [
  {
    id: 'genre',
    label: 'Genere',
    type: 'multiselect',
    options: [
      {id: 'a', label: 'Azione'},
      {id: 'c', label: 'Commedia'},
    ],
  },
  {id: 'year', label: 'Anno', type: 'number', options: []},
];

describe('a popup that is fading out holds no focus trap', () => {
  let tree: ReactTestRenderer;
  let closePanel: () => void;
  let closeDialog: () => void;

  function PanelHarness() {
    const [open, setOpen] = useState(true);
    closePanel = () => setOpen(false);
    return (
      <Presence feature="dialogs">
        {open ? (
          <FilterPanel
            filters={FILTERS}
            active={{}}
            width={400}
            onApply={() => {}}
            onReset={() => {}}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </Presence>
    );
  }

  function DialogHarness() {
    const [open, setOpen] = useState(true);
    closeDialog = () => setOpen(false);
    return (
      <Presence>
        {open ? (
          <ConfirmDialog
            title="Uscire?"
            message="Pileus verrà chiuso."
            confirmLabel="Esci"
            onConfirm={() => setOpen(false)}
            onCancel={() => setOpen(false)}
          />
        ) : null}
      </Presence>
    );
  }

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    act(() => {
      jest.advanceTimersByTime(POPUP_OUT_MS + 50);
    });
    jest.useRealTimers();
    applyAnimations(true);
  });

  it('FilterPanel: the traps go while it fades (both focusSoon attempts land inside)', () => {
    act(() => {
      tree = create(<PanelHarness />);
    });
    // Open, it traps: that is what makes the fade window matter.
    expect(trapped(tree).length).toBeGreaterThan(0);
    act(() => closePanel());
    // Still there for the fade: this is the window the caller's 0 ms and 60 ms
    // requests (and the screens' 50 ms + 60 ms) fall into.
    expect(mounted(tree, 'FilterPanel')).toBe(1);
    act(() => {
      jest.advanceTimersByTime(60);
    });
    expect(mounted(tree, 'FilterPanel')).toBe(1);
    expect(trapped(tree)).toEqual([]);
    // The window ends: the popup is gone once the fade is over.
    act(() => {
      jest.advanceTimersByTime(POPUP_OUT_MS + 50);
    });
    expect(mounted(tree, 'FilterPanel')).toBe(0);
  });

  it('ConfirmDialog: same, for a dialog over settings and the player', () => {
    act(() => {
      tree = create(<DialogHarness />);
    });
    expect(trapped(tree).length).toBeGreaterThan(0);
    act(() => closeDialog());
    expect(mounted(tree, 'ConfirmDialog')).toBe(1);
    act(() => {
      jest.advanceTimersByTime(60);
    });
    expect(mounted(tree, 'ConfirmDialog')).toBe(1);
    expect(trapped(tree)).toEqual([]);
  });

  it('with animations off there is no window at all (control)', () => {
    applyAnimations(false);
    act(() => {
      tree = create(<PanelHarness />);
    });
    act(() => closePanel());
    expect(mounted(tree, 'FilterPanel')).toBe(0);
    expect(trapped(tree)).toEqual([]);
  });
});
