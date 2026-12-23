// Regression: with the server down, "Chi sta guardando?" showed the "Riprova"
// / "Cambia server" row but never the error text, because the message was
// gated on `profiles?.length` and a failed load sets `profiles` to [].

import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

const mockList = jest.fn();
jest.mock('../src/core/api', () => ({
  mycelium: {listProfiles: () => mockList(), setOrigin: jest.fn(), setProfile: jest.fn(), creds: {}},
}));

import {ProfilesScreen} from '../src/screens/ProfilesScreen';
import {AuthProvider} from '../src/state/auth';
import {GrpcError, GrpcStatus} from '../src/core/grpcWeb';

async function mount(): Promise<TestRenderer.ReactTestRenderer> {
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(
      <AuthProvider>
        <ProfilesScreen />
      </AuthProvider>,
    );
  });
  return r;
}

describe('ProfilesScreen when the server cannot be reached', () => {
  afterEach(() => mockList.mockReset());

  it('says why the list is empty, next to "Riprova"', async () => {
    mockList.mockRejectedValue(new GrpcError(GrpcStatus.UNAVAILABLE, 'Server non raggiungibile'));
    const r = await mount();
    const json = JSON.stringify(r.toJSON());
    expect(json).toContain('Riprova');
    expect(json).toContain('Cambia server');
    // The sentence errorText() builds for UNAVAILABLE, on screen.
    expect(json).toContain('Server non raggiungibile. Controlla indirizzo e rete.');
  });

  it('still shows the tiles, with no error, when the list arrives', async () => {
    mockList.mockResolvedValue([
      {profileId: 'p1', name: 'Marco', pinProtected: false, unlocked: true},
      {profileId: 'p2', name: 'Luca', pinProtected: false, unlocked: true},
    ]);
    const r = await mount();
    const json = JSON.stringify(r.toJSON());
    expect(json).toContain('Marco');
    expect(json).toContain('Luca');
    expect(json).not.toContain('Controlla indirizzo e rete');
  });
});