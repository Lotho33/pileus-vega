// A browse read to its end (Browse's `page` and `has_more`, media.proto): the
// details and player paths need the complete list of a season or folder — the
// episode nav, "Prossimo episodio" and Continue Watching all walk it — so a
// plugin that pages (50 episodes a page, say) must not be cut at its first
// page, which is what Browse(page 1) alone gives.
//
// The page that brings nothing new ends the walk, not `has_more`: a plugin
// backed by a plain array answers has_more true on every page, repeating the
// same items (as PluginHome's loadMore and the search already assume).

import {BrowseResponse, CatalogItem, EpisodeInfo} from '../gen/media';
import {mycelium} from './api';

/** A season or folder never gets this long: it only bounds a plugin inventing new ids forever. */
const MAX_PAGES = 40;

/** Every page of Browse(parentId), both channels, each item once. */
export async function browseAll(pluginId: string, parentId: string): Promise<BrowseResponse> {
  const seen = new Set<string>();
  const items: CatalogItem[] = [];
  const episodes: EpisodeInfo[] = [];
  const take = <T extends {id: string}>(into: T[], from: T[]): number => {
    let n = 0;
    for (const x of from) {
      if (!seen.has(x.id)) {
        seen.add(x.id);
        into.push(x);
        n++;
      }
    }
    return n;
  };
  for (let page = 1; page <= MAX_PAGES; page++) {
    // Page 1 as every caller asks for it, the others with the number.
    const r =
      page === 1 ? await mycelium.browse(pluginId, parentId) : await mycelium.browse(pluginId, parentId, '', page);
    const fresh = take(items, r.items) + take(episodes, r.episodes);
    if (!r.hasMore || !fresh) {
      break;
    }
  }
  return BrowseResponse.fromPartial({items, episodes});
}
