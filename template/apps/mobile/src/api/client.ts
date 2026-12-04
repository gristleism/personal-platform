import { MeResponse } from "@app/shared";
import { createHttp, isFixtureMode, type HttpOptions } from "@platform/app/http";

/**
 * The app's API client on @platform/app's base HTTP layer (base url, bearer token, 401 -> sign out).
 * Add one method per endpoint, parsed with its schema from @app/shared. In fixture mode
 * (`EXPO_PUBLIC_USE_FIXTURES=1` or no API url) answer from bundled data instead.
 */
export function createApiClient(opts: HttpOptions & { useFixtures?: boolean } = {}) {
  const http = createHttp(opts);
  const fixtures = opts.useFixtures ?? isFixtureMode(opts.baseUrl);
  return {
    fixtures,
    async getMe(): Promise<MeResponse> {
      if (fixtures) return { kind: "device", tokenId: null, environment: "fixtures" };
      return MeResponse.parse(await http.request("/v1/me"));
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

let client: ApiClient | undefined;
export const getApiClient = (): ApiClient => (client ??= createApiClient());
