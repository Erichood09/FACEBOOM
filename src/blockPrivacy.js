export function filterBlockedActors(items, blockedUserIds) {
  if (!Array.isArray(items) || !(blockedUserIds instanceof Set)) return [];
  return items.filter((item) => !item?.id || !blockedUserIds.has(item.id))
    .filter((item) => !item?.actorUid || !blockedUserIds.has(item.actorUid));
}
