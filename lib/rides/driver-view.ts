/** What ride_driver_view() answers. One stop's address at a time, and only once everyone is in the car. */
interface DriverBase {
  event_id: string;
  driver_id: string;
  first_name: string;
  phone: string | null;
  car: string;
  seats: number;
  on_duty: boolean;
  confirmed: boolean;
  approved: boolean;
  ended: boolean;
  officer_phone: string | null;
  event_title: string;
  /** How long to wait for someone who doesn't come out. The server adds it. */
  no_show_minutes?: number;
}
export interface PickupRider { id: string; name: string | null; group_size: number; status: "assigned" | "arrived" | "picked_up"; arrived_at: string | null }
export interface DriverStop { id: string; name: string | null; group_size: number; address: string; lat: number | null; lng: number | null }

export type DriverView = DriverBase & (
  | { stage: "not_ready" | "waiting" }
  | { stage: "to_pickup" | "boarding"; pickup: { address: string; lat: number; lng: number }; riders: PickupRider[] }
  | { stage: "driving"; stop: DriverStop; stops_left: number }
);
