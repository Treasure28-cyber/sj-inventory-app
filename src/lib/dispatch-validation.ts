export function returnMatchesSourceRider(sourceRiderId: string | null | undefined, selectedRiderId: string) {
  return Boolean(sourceRiderId && selectedRiderId && sourceRiderId === selectedRiderId);
}
