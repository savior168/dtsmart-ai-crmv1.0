export type PiRegistrationStatus = "UNREGISTERED" | "PENDING_REVIEW" | "REVIEWED";

export function piRegistrationStatus(entries: Array<{ direction: number }>, costReviewed: boolean): PiRegistrationStatus {
  if (costReviewed) return "REVIEWED";
  return entries.reduce((sum, entry) => sum + Number(entry.direction), 0) > 0
    ? "PENDING_REVIEW" : "UNREGISTERED";
}
