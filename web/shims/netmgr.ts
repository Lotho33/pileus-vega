// @amazon-devices/keplerscript-netmgr-lib on the web build: just enough for
// core/discovery.ts's localIPv4() — the TV's address from Samsung's webapis.
export const IpType = {IPV4: 0, IPV6: 1};
export const Status = {SUCCESS: 0, FAILURE: 1};

export class NetworkManager {
  getIpConfig(_iface: number, _type: number, cfg: {ipAddresses?: string[]}): number {
    try {
      const ip = (globalThis as any).webapis?.network?.getIp?.();
      if (ip) {
        cfg.ipAddresses = [ip];
        return Status.SUCCESS;
      }
    } catch {
      // No webapis (desktop browser) or no network.
    }
    return Status.FAILURE;
  }
}
