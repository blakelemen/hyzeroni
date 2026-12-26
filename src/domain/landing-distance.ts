import type {
  DistanceFeet,
  FlightPoint,
  SimulatedFlightPath,
} from "./models.ts";

export const BASKET_DISTANCE_FROM_TEE_FEET = 150;

const METERS_PER_FOOT = 0.3048;
const SIMULATION_TIME_LIMIT_SECONDS = 15;
const GROUND_CONTACT_TOLERANCE_METERS = 0.05;
const MAX_FLIGHT_POINTS = 24;

export function calculateDistanceToBasket(
  flight: SimulatedFlightPath,
): DistanceFeet {
  if (
    flight.p.length === 0 ||
    flight.p.length !== flight.t.length ||
    flight.t.some(
      (time) =>
        !Number.isFinite(time) ||
        time < 0 ||
        time > SIMULATION_TIME_LIMIT_SECONDS,
    )
  ) {
    throw new RangeError("TechDisc returned an invalid simulated flight path.");
  }

  const lastIndex = flight.p.length - 1;
  const [north, west, up] = flight.p[lastIndex]!;
  const lastTime = flight.t[lastIndex]!;
  if (![north, west, up].every(Number.isFinite)) {
    throw new RangeError("TechDisc returned an invalid landing position.");
  }
  if (
    lastTime >= SIMULATION_TIME_LIMIT_SECONDS &&
    Math.abs(up) > GROUND_CONTACT_TOLERANCE_METERS
  ) {
    throw new Error(
      "TechDisc simulation ended before the disc landed; this throw cannot be scored.",
    );
  }

  const basketNorth = BASKET_DISTANCE_FROM_TEE_FEET * METERS_PER_FOOT;
  const distanceMeters = Math.hypot(basketNorth - north, west);
  return (distanceMeters / METERS_PER_FOOT) as DistanceFeet;
}

/** Thin the simulated path to a few points for drawing, keeping both ends. */
export function summarizeFlightPath(
  flight: SimulatedFlightPath,
): readonly FlightPoint[] {
  const lastIndex = flight.p.length - 1;
  const count = Math.min(MAX_FLIGHT_POINTS, flight.p.length);
  const feet = (meters: number) =>
    Math.round((meters / METERS_PER_FOOT) * 10) / 10;
  return Array.from({ length: count }, (_, index) => {
    const source =
      count === 1 ? lastIndex : Math.round((index * lastIndex) / (count - 1));
    const [north, west, up] = flight.p[source]!;
    return [flight.t[source]!, feet(north), feet(-west), feet(up)];
  });
}
