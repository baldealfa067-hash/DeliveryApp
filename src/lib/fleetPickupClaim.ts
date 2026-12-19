export const fleetClaimKey="itudoo:fleet-claim";
export const isFleetClaimToken=(value:unknown):value is string =>
  typeof value==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export function pendingFleetClaim():string|null {
  try {const value=sessionStorage.getItem(fleetClaimKey);return isFleetClaimToken(value)?value:null;} catch {return null;}
}
