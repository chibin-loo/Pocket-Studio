/**
 * Checks a GitHub username against ALLOWED_GITHUB_USERS, such as "alice, bob".
 * GitHub usernames ignore upper and lower case. An empty list allows nobody.
 * Spaces, new lines and profile links are accepted too, because they are easy to
 * paste by accident on a phone. None of them can be part of a username.
 */
export function isAllowedUser(allowedUsers: string | undefined, username: string | undefined): boolean {
  if (!username) return false;
  const allowed = (allowedUsers ?? "")
    .split(/[\s,]+/)
    .map((name) => name.toLowerCase().replace(/^@|^https:\/\/github\.com\//, ""))
    .filter(Boolean);
  return allowed.includes(username.toLowerCase());
}
