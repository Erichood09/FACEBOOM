export function summarizeStoryReactions(aggregateCounts, blockedReactions, emojis = []) {
  const blockedCounts = Object.fromEntries(emojis.map((emoji) => [
    emoji,
    (Array.isArray(blockedReactions) ? blockedReactions : [])
      .filter((reaction) => reaction?.emoji === emoji).length
  ]));
  return Object.fromEntries(emojis.map((emoji) => {
    const total = (Array.isArray(aggregateCounts) ? aggregateCounts : [])
      .find((item) => item?.emoji === emoji)?.count || 0;
    return [emoji, Math.max(0, total - blockedCounts[emoji])];
  }));
}
