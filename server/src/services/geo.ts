import { CITY_CENTROIDS, normalizeCity } from '../config.js';

const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Computes great-circle Haversine distance in kilometers between two lat/lng coordinates.
 */
export function haversineDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

/**
 * Computes travel time in minutes for urban Indian delivery traffic.
 * Assumes ~20 km/h effective speed (3 min/km) plus 4 min pickup/handoff buffer.
 */
export function travelTimeMinutes(distanceKm: number): number {
  const raw = Math.round(distanceKm * 2.2 + 3);
  return Math.max(4, Math.min(45, raw));
}

/**
 * Delivery ETA = prep_minutes + distance-based travel time.
 */
export function computeEtaMinutes(prepMinutes: number, distanceKm: number): number {
  return Math.round(prepMinutes + travelTimeMinutes(distanceKm));
}

export function getCityCoordinates(city?: string): { lat: number; lng: number; defaultAddress: string } {
  const norm = normalizeCity(city);
  return CITY_CENTROIDS[norm] || CITY_CENTROIDS.Bengaluru;
}
