import { estimateWaitMinutes } from "@/lib/rides/wait";
import { fallbackDriveMinutes } from "@/lib/rides/match";
import { DEFAULT_RIDE_SETTINGS, type RideSettings } from "@/lib/rides/settings";

export type RideStatus = "waiting" | "assigned" | "arrived" | "picked_up" | "dropped_off" | "cancelled" | "no_show" | "unfinished";

/** What ride_status() answers. The line stays on the server. */
export interface RideStatusRow {
  request_id: string;
  event_id: string;
  org_id: string;
  event_title: string;
  status: RideStatus;
  name: string | null;
  group_size: number;
  /** Their own, while the ride is open. Only this ride's key reads it. */
  address?: string | null;
  requested_at: string;
  arrived_at: string | null;
  pickup_address: string;
  officer_phone: string | null;
  last_call: boolean;
  driver: { name: string; car: string; phone: string | null; back_at: string | null } | null;
  stops_before: number | null;
  line: { riders_ahead: number; cars: Array<{ seats: number; back_at: string | null }> } | null;
}

/** What a rider's own page gets. */
export interface RiderView {
  status: RideStatus;
  eventTitle: string;
  pickup: string;
  name: string | null;
  groupSize: number;
  /** Where this ride goes, while it is open. */
  address: string | null;
  arrivedAt: string | null;
  officerPhone: string | null;
  lastCall: boolean;
  /** Null when nobody can say yet. */
  waitMinutes: number | null;
  /** False when no car driving tonight has enough seats for the group. */
  carFits: boolean;
  driver: { name: string; car: string; phone: string | null } | null;
  stopsBefore: number | null;
  /** How long a car waits at the pickup. */
  carWaitsMinutes: number;
  /** When the car last said where it is, and about how far. Null when its phone shares nothing. */
  car: { seenAt: string; minutesAway: number | null } | null;
}

/** What ride_car_place() answers. */
export interface CarPlace { lat: number; lng: number; seen_at: string; pickup_lat: number; pickup_lng: number; coming: boolean }

/** Only this rider's own wait. How long the line is never leaves the server. */
export function riderView(row: RideStatusRow, now = Date.now(), settings: RideSettings = DEFAULT_RIDE_SETTINGS, car: CarPlace | null = null): RiderView {
  const cars = (row.line?.cars ?? []).map((car) => ({ seats: car.seats, backInMinutes: car.back_at ? (Date.parse(car.back_at) - now) / 60_000 : 0 }));
  return {
    status: row.status, eventTitle: row.event_title, pickup: row.pickup_address, name: row.name, groupSize: row.group_size, address: row.address ?? null,
    arrivedAt: row.arrived_at, officerPhone: row.officer_phone, lastCall: row.last_call,
    waitMinutes: row.line ? estimateWaitMinutes({ ridersAhead: row.line.riders_ahead, groupSize: row.group_size, cars, tripMinutes: settings.tripMinutes }) : null,
    carFits: cars.length === 0 || cars.some((car) => car.seats >= row.group_size),
    driver: row.driver && { name: row.driver.name, car: row.driver.car, phone: row.driver.phone },
    stopsBefore: row.stops_before, carWaitsMinutes: settings.noShowMinutes,
    car: car && { seenAt: car.seen_at, minutesAway: car.coming ? Math.max(1, Math.ceil(fallbackDriveMinutes(car, { lat: car.pickup_lat, lng: car.pickup_lng }, settings))) : null },
  };
}
