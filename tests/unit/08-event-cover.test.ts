import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/mapbox", () => ({ geocodeAddress: async () => null, getMapboxToken: () => null }));

import { eventCoverAddress, eventCoverOrgId, eventCoverPath, eventCoverSrc, publicEventCoverUrl } from "@/lib/event-cover";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const PATH = `event-covers/${ORG}/1700000000000-party.jpg`;

describe("event cover addresses", () => {
  it("saves an address in the app, not a storage link", () => {
    expect(eventCoverAddress(PATH)).toBe(`/api/events/cover?path=${encodeURIComponent(PATH)}`);
    expect(eventCoverPath(eventCoverAddress(PATH))).toBe(PATH);
  });

  it("understands covers saved the old way", () => {
    const old = `https://abc.supabase.co/storage/v1/object/public/photos/${PATH}`;
    expect(eventCoverPath(old)).toBe(PATH);
    expect(eventCoverSrc(old)).toBe(eventCoverAddress(PATH));
  });

  it("leaves outside images alone", () => {
    const unsplash = "https://images.unsplash.com/photo-1?w=1200";
    expect(eventCoverPath(unsplash)).toBeNull();
    expect(eventCoverSrc(unsplash)).toBe(unsplash);
    expect(eventCoverSrc(null)).toBeNull();
  });

  it("refuses anything outside the covers folder", () => {
    expect(eventCoverPath(`/api/events/cover?path=${encodeURIComponent(`${ORG}/receipts/x.pdf`)}`)).toBeNull();
    expect(eventCoverPath(`/api/events/cover?path=${encodeURIComponent(`event-covers/${ORG}/../../${OTHER}/x.jpg`)}`)).toBeNull();
    expect(eventCoverPath("https://abc.supabase.co/storage/v1/object/public/documents/event-covers/x.jpg")).toBeNull();
    expect(eventCoverPath("greekmatch/u1/me.jpg")).toBeNull();
  });

  it("knows which chapter a cover belongs to", () => {
    expect(eventCoverOrgId(PATH)).toBe(ORG);
  });

  it("signs only the public event's own chapter's cover", async () => {
    const createSignedUrl = vi.fn(async (path: string) => ({ data: { signedUrl: `https://signed/${path}` }, error: null }));
    const service = { storage: { from: () => ({ createSignedUrl }) } } as never;
    expect(await publicEventCoverUrl(service, eventCoverAddress(PATH), ORG)).toBe(`https://signed/${PATH}`);
    expect(await publicEventCoverUrl(service, eventCoverAddress(PATH), OTHER)).toBeNull();
    expect(createSignedUrl).toHaveBeenCalledTimes(1);
    expect(await publicEventCoverUrl(service, "https://images.unsplash.com/x", ORG)).toBe("https://images.unsplash.com/x");
  });
});
