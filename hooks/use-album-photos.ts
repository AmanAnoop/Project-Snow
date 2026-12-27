"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Photo } from "@/types";

export type AlbumView = "photos" | "pending" | "instagram" | "approved";
export type AlbumCounts = Record<AlbumView, number>;

/** One tab of an album, a page at a time. `null` for the album loads nothing. */
export function useAlbumPhotos(albumId: string | null, view: AlbumView) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [counts, setCounts] = useState<AlbumCounts | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // An answer for an album or tab that is no longer open is dropped.
  const current = useRef(0);
  const busy = useRef(false);

  const load = useCallback(async (after: string | null) => {
    if (!albumId || (after && busy.current)) return;
    const turn = after ? current.current : ++current.current;
    busy.current = true;
    setLoading(true);
    const params = new URLSearchParams({ album_id: albumId, paged: "1", view, ...(after ? { after } : {}) });
    const res = await fetch(`/api/photos?${params}`).catch(() => null);
    const page = res?.ok ? ((await res.json()) as { photos: Photo[]; next: string | null; counts?: AlbumCounts }) : null;
    if (turn !== current.current) return;
    busy.current = false;
    setLoading(false);
    setFailed(!page);
    if (!page) return;
    setPhotos((prev) => {
      if (!after) return page.photos;
      const have = new Set(prev.map((p) => p.id));
      return [...prev, ...page.photos.filter((p) => !have.has(p.id))];
    });
    setNext(page.next);
    if (page.counts) setCounts(page.counts);
  }, [albumId, view]);

  const reload = useCallback(() => load(null), [load]);
  useEffect(() => {
    setPhotos([]);
    setNext(null);
    setCounts(null);
    void reload();
  }, [reload]);

  return { photos, setPhotos, counts, loading, failed, hasMore: next !== null, loadMore: () => (next ? load(next) : reload()), reload };
}
