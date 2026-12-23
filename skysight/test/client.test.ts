import { describe, expect, it } from "vitest";
import {
  SKYSIGHT_MAX_CACHE_TTL_MS,
  SKYSIGHT_ROUTE_MIN_INTERVAL_MS,
  SkySightApiError,
  SkySightClient,
  SkySightPointCache,
  SkySightTileSessionManager,
} from "../src/client.js";
import { MemoryTokenStore, SkySightSessionManager } from "../src/oauth.js";
import type {
  ForecastAvailability,
  PartnerTileSession,
  PointForecast,
  RasterLayer,
  RouteFeatureCollection,
  VectorLayer,
} from "../src/types.js";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

const SAMPLE_POINT: PointForecast = {
  location: { latitude: -33.36, longitude: 148.1 },
  validTime: "2026-12-24T03:00:00Z",
  model: "skysight",
  thermalHeight: 1850,
  thermalStrength: 2.4,
  cloudBase: 1920,
  midCloudCover: 0.25,
  highCloudCover: 0.1,
  temperature: 28.5,
  surfaceWind: { speed: 4.5, direction: 230 },
  surfaceGust: 8.2,
  thermalTopWind: { speed: 7.6, direction: 260 },
  pressure: 1014.2,
};

const SAMPLE_TILE_SESSION: PartnerTileSession = {
  serverTime: 1797994800,
  expiresAt: 1797996600,
  refreshAfterSeconds: 900,
  tileOrigin: "https://edge3.skysight.io",
  authorizationQuery: "Policy=p&Signature=s&Key-Pair-Id=k",
  satelliteStatusUrl:
    "https://edge3.skysight.io/satellite/status?Policy=p&Signature=s&Key-Pair-Id=k",
  tileTemplates: {
    raster:
      "https://edge3.skysight.io/raster/v1/global/{date}/{time}/{style}/{z}/{x}/{y}?Policy=p&Signature=s&Key-Pair-Id=k",
  },
};

const SAMPLE_ROUTE: RouteFeatureCollection = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: [
          [148.1, -33.36],
          [148.5, -33.15],
        ],
      },
      properties: {
        apiVersion: "1.0",
        requestId: "8e12f29a-94b0-4c86-a7c5-619de0473b92",
        model: "skysight",
        forecastStepMinutes: 30,
        generatedAt: "2026-12-23T02:59:00Z",
        departureTime: "2026-12-23T03:00:00Z",
        arrivalTime: "2026-12-23T03:30:00Z",
        durationSeconds: 1800,
        distanceMeters: 44629,
        timestamps: ["2026-12-23T03:00:00Z", "2026-12-23T03:30:00Z"],
        elapsedSeconds: [0, 1800],
        plannedAltitudesMeters: [1400, 900],
        flightModes: ["thermal", "final"],
        finalGlideStartIndex: 1,
        settings: { airspace: true, performanceFactor: 100, aircraftType: "paraglider" },
        settingSources: {
          airspace: "request",
          performanceFactor: "request",
          aircraftType: "request",
        },
        overview: {
          available: true,
          samples: [
            {
              time: "2026-12-23T03:05:00Z",
              position: { type: "Point", coordinates: [148.175, -33.3] },
              plannedAltitudeM: 1550,
              flightMode: "thermal",
              wind: { altitudeM: 1550, speedMps: 5.12, directionDegreesTrue: 287.4 },
              cumulus: { expected: true, cloudbaseM: 2100, depthM: 300, coverOktas: 3.0 },
              thermal: { heightM: 1960, topM: 2200, peakStrengthMps: 2.6 },
            },
          ],
        },
      },
    },
  ],
};

describe("SkySightClient core endpoints", () => {
  it("calls account, catalogue, availability, tile session, and observation status endpoints", async () => {
    const requests: Array<{ url: string; method: string; auth: string | null; body: unknown }> = [];

    const client = new SkySightClient({
      getAccessToken: async () => "bearer-token-1",
      fetch: async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        requests.push({
          url,
          method: init?.method ?? "GET",
          auth: headers.get("authorization"),
          body: init?.body,
        });

        if (url.endsWith("/account/status")) {
          return jsonResponse({
            data: { status: "active", hasAccess: true, expiresAt: "2027-12-23T00:00:00Z" },
          });
        }
        if (url.endsWith("/account/units")) {
          return jsonResponse({
            data: {
              height: "m",
              distance: "km",
              windSpeed: "km/h",
              verticalSpeed: "m/s",
              temperature: "°C",
            },
          });
        }
        if (url.includes("/layers?model=global&type=vector")) {
          const vectorLayer: VectorLayer = {
            id: "pg-launches",
            name: "PG launches",
            timeResolution: "instant",
            tiles: {
              encoding: "mlt",
              mediaType: "application/vnd.maplibre-tile",
              sourceLayer: "pg_points",
              crs: "EPSG:3857",
              scheme: "xyz",
              minZoom: 3,
              maxZoom: 5,
              template:
                "https://edge3.skysight.io/vector/v1/skysight/{date}/{time}/pg-launches/{pgArea}/{z}/{x}/{y}",
            },
          };
          return jsonResponse({ data: [vectorLayer] });
        }
        if (url.includes("/layers?model=global")) {
          const rasterLayer: RasterLayer = {
            id: "thermal-height",
            name: "Thermal height",
            units: "m",
            revision: 3,
            timeResolution: "instant",
            legend: { mode: "stepped", colorStops: [{ value: 300, rgba: [0, 0, 143, 255] }] },
            tiles: {
              mediaType: "image/webp",
              crs: "EPSG:3857",
              scheme: "xyz",
              tileSize: 256,
              minZoom: 0,
              maxZoom: 7,
              templates: {
                global:
                  "https://edge3.skysight.io/raster/v1/global/{date}/{time}/thermal-height/{z}/{x}/{y}",
                model:
                  "https://edge3.skysight.io/raster/v1/{model}/{date}/{time}/thermal-height/{z}/{x}/{y}",
              },
            },
          };
          return jsonResponse({ data: [rasterLayer] });
        }
        if (url.includes("/forecasts/latest")) {
          const availability: ForecastAvailability = {
            location: { latitude: -33.36, longitude: 148.1 },
            date: "2026-12-23",
            timeZone: "UTC",
            updatedAt: "2026-12-23T01:42:08Z",
            frames: [],
            daily: [],
            models: [],
            links: { layers: "/api/v2/layers?model=global", tileSession: "/api/v2/tiles/session" },
          };
          return jsonResponse({ data: availability });
        }
        if (url.endsWith("/tiles/session")) {
          return jsonResponse({ data: SAMPLE_TILE_SESSION });
        }
        if (url.startsWith("https://edge3.skysight.io/satellite/status")) {
          return jsonResponse({
            himawari: {
              available: true,
              bounds: { lat_min: -65, lat_max: 73, lon_min: 99, lon_max: 180 },
              timestamp: 1797985800,
              type: "satellite",
            },
          });
        }
        return new Response("Not found", { status: 404 });
      },
    });

    const status = await client.getAccountStatus();
    expect(status.hasAccess).toBe(true);

    const units = await client.getAccountUnits();
    expect(units.windSpeed).toBe("km/h");

    const rasters = await client.listLayers({ model: "global", type: "raster" });
    expect(rasters[0]?.tiles.mediaType).toBe("image/webp");

    const vectors = await client.listLayers({ model: "global", type: "vector" });
    expect(vectors[0]?.tiles.sourceLayer).toBe("pg_points");

    const latest = await client.getLatestForecast({ lat: -33.36, lon: 148.1, date: "2026-12-23" });
    expect(latest.timeZone).toBe("UTC");

    const grant = await client.createTileSession();
    expect(grant.tileOrigin).toBe("https://edge3.skysight.io");

    const obs = await client.getObservationStatus(grant);
    expect(obs.himawari?.available).toBe(true);

    // POST /tiles/session sends no body and no query params.
    const tileReq = requests.find((r) => r.url.endsWith("/tiles/session"));
    expect(tileReq?.method).toBe("POST");
    expect(tileReq?.body).toBeUndefined();

    // Observation status on edge3 uses signed URL without Bearer header.
    const obsReq = requests.find((r) =>
      r.url.startsWith("https://edge3.skysight.io/satellite/status"),
    );
    expect(obsReq?.auth).toBeNull();
  });

  it("retries once on HTTP 401 after forcing a token refresh", async () => {
    const store = new MemoryTokenStore({
      accessToken: "stale-token",
      tokenType: "Bearer",
      expiresAtMs: Date.now() + 600_000,
      scope: "account:status",
      scopes: ["account:status"],
      refreshToken: "ref-1",
      obtainedAtMs: Date.now(),
    });

    let apiCalls = 0;
    const session = new SkySightSessionManager({
      clientId: "farther-web",
      store,
      fetch: async () =>
        jsonResponse({
          access_token: "fresh-token",
          token_type: "Bearer",
          expires_in: 3600,
          scope: "account:status",
          refresh_token: "ref-2",
        }),
    });

    const client = new SkySightClient({
      session,
      fetch: async (_url, init) => {
        apiCalls += 1;
        const auth = new Headers(init?.headers).get("authorization");
        if (auth === "Bearer stale-token") {
          return jsonResponse(
            {
              type: "https://skysight.io/problems/invalid_token",
              title: "Unauthorized",
              status: 401,
              code: "invalid_token",
              detail: "Token expired.",
            },
            401,
          );
        }
        return jsonResponse({
          data: { status: "active", hasAccess: true, expiresAt: "2027-12-23T00:00:00Z" },
        });
      },
    });

    const status = await client.getAccountStatus();
    expect(status.hasAccess).toBe(true);
    expect(apiCalls).toBe(2);
    expect(store.read()?.accessToken).toBe("fresh-token");
  });
});

describe("getPointForecast validation, 24h device cache, and daily quota tracking", () => {
  it("validates UTC :00/:30 timestamps and enforces 24-hour cache ceiling and UTC daily counter", async () => {
    let clockMs = Date.parse("2026-12-23T12:00:00Z");
    const pointCache = new SkySightPointCache({
      defaultTtlMs: 72 * 60 * 60 * 1000, // deliberately > 24h -> must be clamped
      now: () => clockMs,
    });

    let networkCalls = 0;
    const client = new SkySightClient({
      getAccessToken: async () => "token",
      pointCache,
      now: () => clockMs,
      fetch: async () => {
        networkCalls += 1;
        return jsonResponse({ data: SAMPLE_POINT });
      },
    });

    await expect(
      client.getPointForecast({ lat: -33.36, lon: 148.1, time: "2026-12-24T03:15:00Z" }),
    ).rejects.toThrow(RangeError);
    await expect(
      client.getPointForecast({ lat: -33.36, lon: 148.1, time: "2026-12-24T03:00:00+00:00" }),
    ).rejects.toThrow(RangeError);
    await expect(
      client.getPointForecast({ lat: -33.36, lon: 148.1, time: "2026-02-30T03:00:00Z" }),
    ).rejects.toThrow(RangeError);

    const first = await client.getPointForecast({
      lat: -33.36,
      lon: 148.1,
      time: "2026-12-24T03:00:00Z",
    });
    expect(first.thermalHeight).toBe(1850);
    expect(networkCalls).toBe(1);
    expect(pointCache.getDailyUsage(clockMs)).toEqual({
      dateUtc: "2026-12-23",
      count: 1,
      limit: 24,
      remaining: 23,
    });

    // 23 hours later: still cached on device; zero network requests, counter unchanged.
    clockMs += 23 * 60 * 60 * 1000;
    const cached = await client.getPointForecast({
      lat: -33.36,
      lon: 148.1,
      time: "2026-12-24T03:00:00Z",
    });
    expect(cached.thermalHeight).toBe(1850);
    expect(networkCalls).toBe(1);
    // New UTC day (2026-12-24): daily usage counter reset to 0.
    expect(pointCache.getDailyUsage(clockMs).count).toBe(0);

    // 2 hours later (25h total > 24h legal cap): cache entry expired despite 72h defaultTtlMs!
    clockMs += 2 * 60 * 60 * 1000;
    expect(SKYSIGHT_MAX_CACHE_TTL_MS).toBe(24 * 60 * 60 * 1000);
    await client.getPointForecast({
      lat: -33.36,
      lon: 148.1,
      time: "2026-12-24T03:00:00Z",
    });
    expect(networkCalls).toBe(2);
    expect(pointCache.getDailyUsage(clockMs).count).toBe(1);
  });
});

describe("calculateRoute validation, GeoJSON response, cooldown, and 429 handling", () => {
  it("validates point count and performanceFactor, returns GeoJSON directly, and tracks 60s cooldown", async () => {
    let clockMs = 1_700_000_000_000;
    const client = new SkySightClient({
      getAccessToken: async () => "token",
      now: () => clockMs,
      fetch: async () =>
        jsonResponse(SAMPLE_ROUTE, 200, {
          "Content-Type": "application/geo+json",
          "X-Request-ID": "8e12f29a-94b0-4c86-a7c5-619de0473b92",
        }),
    });

    await expect(
      client.calculateRoute({ points: [{ type: "Point", coordinates: [148.1, -33.36] }] }),
    ).rejects.toThrow(RangeError);

    await expect(
      client.calculateRoute({
        points: [
          { type: "Point", coordinates: [148.1, -33.36] },
          { type: "Point", coordinates: [148.5, -33.15] },
        ],
        performanceFactor: 135,
      }),
    ).rejects.toThrow(RangeError);

    expect(client.getRouteCooldownRemainingMs()).toBe(0);
    const route = await client.calculateRoute({
      points: [
        { type: "Point", coordinates: [148.1, -33.36] },
        { type: "Point", coordinates: [148.5, -33.15] },
      ],
      aircraftType: "paraglider",
      performanceFactor: 100,
      overview: true,
    });

    expect(route.type).toBe("FeatureCollection");
    expect(route.features[0].properties.settings.aircraftType).toBe("paraglider");
    expect(route.features[0].properties.overview?.samples[0]?.thermal.peakStrengthMps).toBe(2.6);
    expect(client.getRouteCooldownRemainingMs()).toBe(SKYSIGHT_ROUTE_MIN_INTERVAL_MS);

    clockMs += 45_000;
    expect(client.getRouteCooldownRemainingMs()).toBe(15_000);
    clockMs += 20_000;
    expect(client.getRouteCooldownRemainingMs()).toBe(0);
  });

  it("exposes Retry-After and X-Request-ID on HTTP 429 and records cooldown on upstream 503", async () => {
    let clockMs = 1_700_000_000_000;
    let mode: "429" | "503" = "429";

    const client = new SkySightClient({
      getAccessToken: async () => "token",
      now: () => clockMs,
      fetch: async () => {
        if (mode === "429") {
          return jsonResponse(
            {
              type: "https://skysight.io/problems/rate_limit_exceeded",
              title: "Too many requests",
              status: 429,
              code: "rate_limit_exceeded",
              detail: "Rate limit exceeded.",
            },
            429,
            { "Retry-After": "90", "X-Request-ID": "req-429-abc" },
          );
        }
        return jsonResponse(
          {
            type: "https://skysight.io/problems/route_service_unavailable",
            title: "Service unavailable",
            status: 503,
            code: "route_service_unavailable",
            detail: "Routing service temporarily unavailable.",
            requestId: "req-503-xyz",
          },
          503,
        );
      },
    });

    const request = {
      points: [
        { type: "Point" as const, coordinates: [148.1, -33.36] as [number, number] },
        { type: "Point" as const, coordinates: [148.5, -33.15] as [number, number] },
      ],
    };

    try {
      await client.calculateRoute(request);
      expect.unreachable("should have thrown 429");
    } catch (error) {
      expect(error).toBeInstanceOf(SkySightApiError);
      const apiError = error as SkySightApiError;
      expect(apiError.status).toBe(429);
      expect(apiError.retryAfterSeconds).toBe(90);
      expect(apiError.requestId).toBe("req-429-abc");
    }
    expect(client.getRouteCooldownRemainingMs()).toBe(90_000);

    clockMs += 100_000;
    mode = "503";
    await expect(client.calculateRoute(request)).rejects.toMatchObject({
      status: 503,
      requestId: "req-503-xyz",
    });
    expect(client.getRouteCooldownRemainingMs()).toBe(SKYSIGHT_ROUTE_MIN_INTERVAL_MS);
  });
});

describe("SkySightTileSessionManager", () => {
  it("deduplicates concurrent grants, renews skew-safely, and supports invalidation", async () => {
    // Local clock is intentionally 2 hours ahead of serverTime to prove skew safety.
    let localClockMs = (SAMPLE_TILE_SESSION.serverTime + 7200) * 1000;
    let calls = 0;

    const manager = new SkySightTileSessionManager({
      now: () => localClockMs,
      createTileSession: async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return {
          ...SAMPLE_TILE_SESSION,
          authorizationQuery: `Policy=p${calls}&Signature=s${calls}&Key-Pair-Id=k`,
        };
      },
    });

    const [a, b] = await Promise.all([manager.getSession(), manager.getSession()]);
    expect(calls).toBe(1);
    expect(a.authorizationQuery).toBe("Policy=p1&Signature=s1&Key-Pair-Id=k");
    expect(b.authorizationQuery).toBe(a.authorizationQuery);

    // 10 minutes later (< 15 min refreshAfterSeconds): still cached.
    localClockMs += 600_000;
    const cached = await manager.getSession();
    expect(calls).toBe(1);
    expect(cached.authorizationQuery).toBe("Policy=p1&Signature=s1&Key-Pair-Id=k");

    // 6 more minutes later (16 min > 15 min): auto-renews.
    localClockMs += 360_000;
    const renewed = await manager.getSession();
    expect(calls).toBe(2);
    expect(renewed.authorizationQuery).toBe("Policy=p2&Signature=s2&Key-Pair-Id=k");

    // Explicit invalidate forces renewal on next getSession.
    manager.invalidate();
    expect(manager.peekSession()).toBeNull();
    const forced = await manager.getSession();
    expect(calls).toBe(3);
    expect(forced.authorizationQuery).toBe("Policy=p3&Signature=s3&Key-Pair-Id=k");
  });
});
