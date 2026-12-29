import {mycelium} from '../src/core/api';
import {downloadedIndex} from '../src/downloads/downloadedIndex';

describe('already downloaded', () => {
  beforeEach(() => {
    downloadedIndex.reset();
    mycelium.creds.profileId = 'prof';
    jest.spyOn(mycelium, 'listDownloads').mockResolvedValue({
      downloads: [
        {pluginId: 'p', mediaId: 'done', status: 'completed'},
        {pluginId: 'p', mediaId: 'coming', status: 'queued'},
        {pluginId: 'p', mediaId: 'failed', status: 'failed'},
      ],
    } as never);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    mycelium.creds.profileId = '';
  });

  test('completed or on its way counts, a failed one does not', async () => {
    await downloadedIndex.refresh();
    expect(downloadedIndex.has('p', 'done')).toBe(true);
    expect(downloadedIndex.has('p', 'coming')).toBe(true);
    expect(downloadedIndex.has('p', 'failed')).toBe(false);
    expect(downloadedIndex.has('other', 'done')).toBe(false);
  });

  test('another profile does not see them', async () => {
    await downloadedIndex.refresh();
    mycelium.creds.profileId = 'kid';
    expect(downloadedIndex.has('p', 'done')).toBe(false);
  });

  test('a request marks it at once', () => {
    downloadedIndex.markRequested('p', ['new']);
    expect(downloadedIndex.has('p', 'new')).toBe(true);
  });

  test('a list asked for before a delete does not bring the download back', async () => {
    let answer!: (v: never) => void;
    jest.spyOn(mycelium, 'listDownloads').mockReturnValue(new Promise(r => (answer = r)) as never);
    const old = downloadedIndex.refresh(true);
    downloadedIndex.apply([]);
    answer({downloads: [{pluginId: 'p', mediaId: 'done', status: 'completed'}]} as never);
    await old;
    expect(downloadedIndex.has('p', 'done')).toBe(false);
  });

  test('nor does it lose one requested meanwhile', async () => {
    let answer!: (v: never) => void;
    jest.spyOn(mycelium, 'listDownloads').mockReturnValue(new Promise(r => (answer = r)) as never);
    const old = downloadedIndex.refresh(true);
    downloadedIndex.markRequested('p', ['new']);
    answer({downloads: []} as never);
    await old;
    expect(downloadedIndex.has('p', 'new')).toBe(true);
  });
});
