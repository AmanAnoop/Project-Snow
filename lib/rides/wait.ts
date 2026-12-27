export interface WaitCar {
  seats: number;
  /** Minutes until it is at the pickup point. 0 when it is there. */
  backInMinutes: number;
}

/**
 * About how long someone still waits: cars fill in order and go out again when
 * they are back. Rounded up to 5 minutes, because it is a guess. Null when no
 * car is driving, or none has enough seats for the group.
 */
export function estimateWaitMinutes({ ridersAhead, groupSize, cars, tripMinutes }: { ridersAhead: number; groupSize: number; cars: readonly WaitCar[]; tripMinutes: number }): number | null {
  const fleet = cars.filter((car) => car.seats > 0).map((car) => ({ seats: car.seats, at: Math.max(0, car.backInMinutes) }));
  if (!fleet.some((car) => car.seats >= groupSize)) return null;
  let ahead = Math.max(0, ridersAhead);
  for (let trips = 0; trips < 500; trips += 1) {
    const car = fleet.reduce((first, next) => (next.at < first.at ? next : first));
    if (car.seats >= ahead + groupSize) return Math.max(5, Math.ceil(car.at / 5) * 5);
    ahead = Math.max(0, ahead - car.seats);
    car.at += tripMinutes;
  }
  return null;
}
