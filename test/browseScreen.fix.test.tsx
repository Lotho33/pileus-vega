// Regression: a folder whose children arrive on the `episodes` channel (an
// anime with no declared seasons) must list them, not show the empty state.
// mycelium routes media tagged as an episode into BrowseResponse.episodes and
// leaves items empty, as SeriesLayout.loadSeason and episodesOf already do.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockBrowse = jest.fn();
jest.mock('../src/core/api', () => ({
  __esModule: true,
  mycelium: {browse: (...a: unknown[]) => mockBrowse(...(a as [string, string]))},
}));

import {BrowseScreen} from '../src/details/BrowseScreen';
import {BrowseResponse, CatalogItem, EpisodeInfo} from '../src/gen/media';
import {computeLayout} from '../src/home/layout';

const L = computeLayout(1920, 1080);

const episodes = (n: number): EpisodeInfo[] =>
  Array.from({length: n}, (_, i) =>
    EpisodeInfo.fromPartial({
      id: `ep-${i + 1}`,
      title: `Episode Absolute ${i + 1}`,
      episodeNumber: i + 1,
      seasonNumber: 0,
      thumbnailUrl: `t-${i + 1}.jpg`,
      parentId: 'folder',
      extra: {},
    }),
  );

const itemEpisodes = (n: number): CatalogItem[] =>
  Array.from({length: n}, (_, i) =>
    CatalogItem.fromPartial({
      id: `ep-${i + 1}`,
      title: `Episode Absolute ${i + 1}`,
      episodeNumber: i + 1,
      seasonNumber: 0,
      posterUrl: `t-${i + 1}.jpg`,
      isDir: false,
    }),
  );

async function renderBrowse(r: BrowseResponse): Promise<string> {
  mockBrowse.mockResolvedValue(r);
  let tree!: TestRenderer.ReactTestRenderer;
  act(() => {
    tree = TestRenderer.create(
      <BrowseScreen
        pluginId="p"
        parentId="folder"
        title="Anime"
        L={L}
        onBack={() => {}}
        onOpen={() => {}}
        onPlay={() => {}}
      />,
    );
  });
  await act(async () => {});
  return JSON.stringify(tree.toJSON());
}

describe('BrowseScreen episodes channel', () => {
  afterEach(() => {
    mockBrowse.mockReset();
  });

  it('lists episodes that come on the episodes channel', async () => {
    const s = await renderBrowse(BrowseResponse.fromPartial({items: [], episodes: episodes(30)}));
    expect(s).not.toContain('Niente da mostrare');
    expect(s).toContain('Episode Absolute 1');
  });

  it('still lists items that come on the items channel', async () => {
    const s = await renderBrowse(BrowseResponse.fromPartial({items: itemEpisodes(30), episodes: []}));
    expect(s).not.toContain('Niente da mostrare');
    expect(s).toContain('Episode Absolute 1');
  });
});
