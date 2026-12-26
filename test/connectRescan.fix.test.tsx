// Regression (audit: «Riprova scansione automatica» non svuota i server già
// trovati): ConnectScreen's discovery effect restarts on [session.serverInput,
// scan] and only setScanning(true), never clears `found`. The rows branch is
// `found.length ? rows : scanning ? … : …`, so after a rescan the servers of
// the previous scan stay on screen for the whole sweep (up to 1270 hosts, tens
// of seconds) with no spinner and no «Ricerca server Mycelium…», and if the new
// scan finds nothing «Server non trovato automaticamente» can never appear.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

interface FoundServer {
  host: string;
  version: string;
}
interface ScanOpts {
  lastHost: string | null;
  onFound: (s: FoundServer) => void;
  isCancelled: () => boolean;
}
interface Scan {
  opts: ScanOpts;
  finish: () => void;
}

const scans: Scan[] = [];
const mockConnect = jest.fn(async () => undefined);
const mockDiscover = jest.fn(
  (opts: ScanOpts) =>
    new Promise<void>(resolve => {
      scans.push({opts, finish: () => resolve()});
    }),
);
const mockAuth = {connect: mockConnect, session: {serverInput: ''}};

jest.mock('../src/core/discovery', () => ({discoverServers: (opts: ScanOpts) => mockDiscover(opts)}));
jest.mock('../src/state/auth', () => ({useAuth: () => mockAuth, errorText: () => 'Errore.'}));
jest.mock('@amazon-devices/react-native-svg', () => ({SvgXml: () => null}));
// The real Spinner is an Animated.loop: no timer is left running past teardown.
jest.mock('../src/components/Spinner', () => ({Spinner: () => null}));

import {ConnectScreen} from '../src/screens/ConnectScreen';

beforeEach(() => {
  scans.length = 0;
  mockDiscover.mockClear();
});

/** Every string the tree renders, so a stale row or a missing message is visible. */
function texts(r: TestRenderer.ReactTestRenderer): string {
  const out: string[] = [];
  const walk = (n: unknown) => {
    if (typeof n === 'string') {
      out.push(n);
    } else if (Array.isArray(n)) {
      n.forEach(walk);
    } else if (n && typeof n === 'object') {
      walk((n as {children?: unknown}).children);
    }
  };
  walk(r.toJSON());
  return out.join('|');
}

function pressRescan(r: TestRenderer.ReactTestRenderer) {
  const link = r.root.find(n => n.props.accessibilityLabel === 'Riprova scansione automatica');
  act(() => {
    link.props.onPress();
  });
}

/** Let a scan's promise (and the `setScanning(false)` in its finally) land. */
async function finishScan(i: number) {
  await act(async () => {
    scans[i].finish();
  });
}

function mounted(): TestRenderer.ReactTestRenderer {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(<ConnectScreen />);
  });
  return r;
}

test('«Riprova scansione automatica» starts a new scan with no server on screen', async () => {
  const r = mounted();
  act(() => {
    scans[0].opts.onFound({host: '192.168.1.42', version: '1.0'});
  });
  await finishScan(0);
  expect(mockDiscover).toHaveBeenCalledTimes(1);
  expect(texts(r)).toContain('192.168.1.42');

  pressRescan(r);
  expect(mockDiscover).toHaveBeenCalledTimes(2);
  const after = texts(r);
  expect(after).toContain('Ricerca server Mycelium…');
  expect(after).not.toContain('192.168.1.42');
  act(() => r.unmount());
});

test('a rescan that finds nothing can say «Server non trovato automaticamente»', async () => {
  const r = mounted();
  act(() => {
    scans[0].opts.onFound({host: '192.168.1.42', version: '1.0'});
  });
  await finishScan(0);
  pressRescan(r);
  await finishScan(1);
  const after = texts(r);
  expect(after).toContain('Server non trovato automaticamente');
  expect(after).not.toContain('192.168.1.42');
  act(() => r.unmount());
});
