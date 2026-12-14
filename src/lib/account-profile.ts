export function displayNameFromMetadata(metadata: Record<string, unknown> | null | undefined, email?: string | null) {
  const fullName = metadata?.full_name;
  if (typeof fullName === "string" && fullName.trim()) return fullName.trim();
  return email?.split("@")[0] || "Workspace member";
}

export function initialsFromName(name: string) {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "SJ";
}

export function shouldNudgePassword(metadata: Record<string, unknown> | null | undefined) {
  return !metadata?.password_changed_at;
}
