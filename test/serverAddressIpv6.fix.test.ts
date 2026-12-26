import {originFor, parseServerAddressInput} from '../src/core/serverAddress';

describe('parseServerAddressInput with bare IPv6', () => {
  it('fd00::1 (LAN, no port) is not truncated and does not invent port 1', () => {
    const a = parseServerAddressInput('fd00::1');
    expect(a).toMatchObject({remote: false, host: 'fd00::1', port: undefined});
    expect(originFor(a)).toBe('http://[fd00::1]:8000');
  });

  it('2001:db8::1 (public) keeps the whole address', () => {
    const a = parseServerAddressInput('2001:db8::1');
    expect(a).toMatchObject({remote: true, host: '2001:db8::1', port: undefined});
    expect(originFor(a)).toBe('https://[2001:db8::1]');
  });

  it('bracketed IPv6 with port still works', () => {
    const a = parseServerAddressInput('[fd00::1]:8080');
    expect(a).toMatchObject({remote: false, host: 'fd00::1', port: 8080});
    expect(originFor(a)).toBe('http://[fd00::1]:8080');
  });

  it('loopback ::1 stays LAN with no port', () => {
    expect(parseServerAddressInput('::1')).toMatchObject({
      remote: false,
      host: '::1',
      port: undefined,
    });
  });

  it('explicit scheme with a bare IPv6 keeps the whole address', () => {
    const a = parseServerAddressInput('http://fd00::1');
    expect(a).toMatchObject({remote: true, host: 'fd00::1', port: undefined});
    expect(originFor(a)).toBe('http://[fd00::1]');
  });
});