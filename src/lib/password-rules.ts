export const MIN_PASSWORD_LENGTH = 10;

export function validatePasswordChange(current: string, next: string, confirmation: string) {
  if (next.length < MIN_PASSWORD_LENGTH) return "Use at least 10 characters for your new password.";
  if (next !== confirmation) return "The new passwords do not match.";
  if (next === current) return "Choose a password different from your current password.";
  return null;
}

export function passwordStrengthHint(value: string) {
  return value.length >= MIN_PASSWORD_LENGTH
    ? "Good length. A mix of words, numbers or symbols makes it harder to guess."
    : `Use at least ${MIN_PASSWORD_LENGTH} characters. A mix of words, numbers or symbols is stronger.`;
}
