/**
 * Checks a GitHub username against ALLOWED_GITHUB_USERS, such as "alice, bob".
 * GitHub usernames ignore upper and lower case. An empty list allows nobody.
 */
export function isAllowedUser(allowedUsers: string | undefined, username: string | undefined): boolean {
  if (!username) return false;
  const allowed = (allowedUsers ?? "")
    .split(",")
    .map((name) => name.trim().replace(/^@/, "").toLowerCase())
    .filter(Boolean);
  return allowed.includes(username.toLowerCase());
}
