// Regression: a folder reopened at a remembered episode mounted
// `startAt + 8` rows from index 0 on the first frame (initialNumToRender),
// instead of starting the window there with initialScrollIndex (the FlatList
// already has getItemLayout). A folder remembered at row 200 mounted 208
// focusable tiles.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockBrowse = jest.fn();
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {browse: (...a: unknown[]) => mockBrowse(...(a as [string, string, string]))},
}));

import {BrowseScreen} from '../src/details/BrowseScreen';
import {BrowseResponse, CatalogItem} from '../src/gen/media';
import {computeLayout} from '../src/home/layout';

const L = computeLayout(1920, 1080);
const TOTAL = 300;

const folderItems = (n: number): CatalogItem[] =>
  Array.from({length: n}, (_, i) =>
    CatalogItem.fromPartial({
      id: `ep-${i + 1}`,
      title: `Episode Absolute ${i + 1}`,
      episodeNumber: i + 1,
      seasonNumber: 0,
      posterUrl: '',
      isDir: false,
    }),
  );

/** The row's own label: nothing else in the tree carries it. */
const isTile = (n: any) =>
  typeof n.props?.accessibilityLabel === 'string' && /^Episode Absolute \d+$/.test(n.props.accessibilityLabel);
const tileIndex = (n: any) => Number(n.props.accessibilityLabel.split(' ').pop()) - 1;

async function mount(parentId: string): Promise<TestRenderer.ReactTestRenderer> {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(
      <BrowseScreen
        pluginId="p"
        parentId={parentId}
        title="Anime"
        L={L}
        onBack={() => {}}
        onOpen={() => {}}
        onPlay={() => {}}
      />,
    );
  });
  // The folder is read with an RPC after the first render.
  await act(async () => {});
  return r;
}

const mountedTiles = (r: TestRenderer.ReactTestRenderer) =>
  Array.from(new Set(r.root.findAll(isTile).map(tileIndex))).sort((a, b) => a - b);

describe('BrowseScreen first window', () => {
  beforeEach(() => {
    mockBrowse.mockResolvedValue(
      BrowseResponse.fromPartial({items: folderItems(TOTAL), episodes: [], hasMore: false}),
    );
  });
  afterEach(() => {
    mockBrowse.mockReset();
  });

  it('starts the window at the remembered episode, not at the top of the folder', async () => {
    const first = await mount('folder-a');
    // What a remote walk down leaves remembered: the deepest row on screen.
    const deepest = Math.max(...mountedTiles(first));
    expect(deepest).toBeGreaterThan(0);
    await act(async () => {
      first.root.findAll(n => isTile(n) && tileIndex(n) === deepest)[0].props.onFocus();
    });
    first.unmount();

    const on = mountedTiles(await mount('folder-a'));
    // The window is a screenful, wherever it starts.
    expect(on.length).toBeLessThanOrEqual(12);
    // The remembered episode is the one that must be there to take focus.
    expect(on).toContain(deepest);
    expect(on).not.toContain(0);
  });
});