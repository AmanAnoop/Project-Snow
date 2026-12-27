import { DEFAULT_RIDE_MATCH_SETTINGS, type RideMatchSettings } from "@/lib/rides/match";

/** Every number of the night. A chapter can change each one; a value out of range falls back to the usual one. */
export interface RideSettings extends RideMatchSettings {
  /** How long a car waits for someone who doesn't come out. */
  noShowMinutes: number;
  /** One car's trip out and back, for the wait shown to riders. */
  tripMinutes: number;
  /** Officers are warned above this wait. */
  longWaitMinutes: number;
  /** Points for covering a driving shift. */
  driverPoints: number;
  /** Last call starts by itself this long before the event ends. An officer can start it any time. */
  lastCallBeforeEndMinutes: number;
}

export const DEFAULT_RIDE_SETTINGS: RideSettings = { ...DEFAULT_RIDE_MATCH_SETTINGS, noShowMinutes: 5, tripMinutes: 25, longWaitMinutes: 20, driverPoints: 10, lastCallBeforeEndMinutes: 30 };

/** The least and the most for each. The database checks the same ones (migration 350). */
export const RIDE_SETTING_RANGE: Record<keyof RideSettings, [number, number]> = {
  maxPasses: [1, 10], poolSize: [1, 14], maxExtraMinutesPerRequest: [0, 60], dispatchLeadMinutes: [0, 15], soloWaitMinutes: [0, 30], lastCallTieMinutes: [0, 60],
  maxDestinationMinutes: [5, 120], fallbackRoadFactor: [1, 3], fallbackSpeedMph: [5, 60], noShowMinutes: [1, 30], tripMinutes: [5, 120], longWaitMinutes: [5, 240], driverPoints: [0, 1000],
  lastCallBeforeEndMinutes: [0, 180],
};

/** Whether last call is on: an officer started it, or the event is about to end. */
export function isLastCall(night: { last_call_at: string | null; ends_at: string }, settings: RideSettings, now = Date.now()): boolean {
  return night.last_call_at !== null || now >= lastCallStarts(night, settings);
}
export function lastCallStarts(night: { last_call_at: string | null; ends_at: string }, settings: RideSettings): number {
  return night.last_call_at !== null ? Date.parse(night.last_call_at) : Date.parse(night.ends_at) - settings.lastCallBeforeEndMinutes * 60_000;
}

export function readRideSettings(saved: unknown): RideSettings {
  const values = (saved && typeof saved === "object" ? saved : {}) as Record<string, unknown>;
  const settings = { ...DEFAULT_RIDE_SETTINGS };
  for (const key of Object.keys(RIDE_SETTING_RANGE) as Array<keyof RideSettings>) {
    const value = values[key];
    const [least, most] = RIDE_SETTING_RANGE[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= least && value <= most) settings[key] = value;
  }
  return settings;
}
