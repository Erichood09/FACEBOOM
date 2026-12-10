export function summarizeStoryReactions(reactions, blockedIds = [], emojis = []) {
  const hiddenIds = new Set(blockedIds);
  const visibleReactions = (Array.isArray(reactions) ? reactions : [])
    .filter((reaction) => !hiddenIds.has(reaction?.id) && !hiddenIds.has(reaction?.userId));
  return {
    visibleReactions,
    counts: Object.fromEntries(emojis.map((emoji) => [
      emoji,
      visibleReactions.filter((reaction) => reaction.emoji === emoji).length
    ]))
  };
}
