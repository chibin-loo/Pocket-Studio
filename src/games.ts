// Finds the user's games, so nobody has to look up an ID.

const PREFIX = "game:";

export interface Game {
  name: string;
  placeId: string;
}

/** Remembers a game made with create_game, so Claude can find it in a new chat. */
export async function rememberGame(storage: KVNamespace, game: Game): Promise<void> {
  await storage.put(PREFIX + game.placeId, "", { metadata: game });
}

export async function listGames(storage: KVNamespace): Promise<Game[]> {
  const { keys } = await storage.list<Game>({ prefix: PREFIX });
  return keys.flatMap((key) => (key.metadata ? [key.metadata] : []));
}

/** The user's public games, made by any means. Roblox doesn't list private ones here. */
export async function listPublicGames(userId: string): Promise<Game[]> {
  const response = await fetch(
    `https://games.roblox.com/v2/users/${encodeURIComponent(userId)}/games?accessFilter=Public&limit=50&sortOrder=Desc`,
    { signal: AbortSignal.timeout(10_000) },
  );
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Roblox did not list the games (${response.status}).`);
  }
  const { data } = (await response.json()) as { data?: { name: string; rootPlace?: { id: number } | null }[] };
  return (data ?? []).flatMap((game) => (game.rootPlace ? [{ name: game.name, placeId: String(game.rootPlace.id) }] : []));
}
