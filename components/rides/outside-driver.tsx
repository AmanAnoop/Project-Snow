"use client";

import { useEffect, useState } from "react";
import { DriverScreen } from "@/components/rides/driver-screen";
import { doorFromHash, newRideSecret, remember } from "@/lib/rides/client";

interface Key { link: string; driver: string }
const saved = remember<Key>("touse-driver");

/** Someone from another group who drives tonight. Their phone's own secret brings them back to the same drive. */
export function OutsideDriver() {
  const [key, setKey] = useState<Key | null | undefined>(undefined);
  useEffect(() => {
    const link = doorFromHash(window.location.hash)?.token;
    const mine = saved.read();
    if (mine.link && mine.driver && (!link || link === mine.link)) return setKey({ link: mine.link, driver: mine.driver });
    if (!link) return setKey(null);
    // Another night's link starts over with a new secret.
    const next = { link, driver: newRideSecret() };
    saved.write(next);
    setKey(next);
  }, []);
  if (key === undefined) return null;
  if (key === null) return <p className="text-sm">Open the driver link the officer sent you.</p>;
  return <DriverScreen path="public/drive" ask={key} signUp={{ name: "", phone: "" }} />;
}
