export function summarizeStoryViews(totalCount, blockedViewerIds = [], blockedIds = [], viewers = []) {
  const hidden = new Set(blockedIds);
  const hiddenCount = new Set(blockedViewerIds.filter((id) => hidden.has(id))).size;
  return {
    count: Math.max(0, (Number.isFinite(totalCount) ? totalCount : 0) - hiddenCount),
    visibleViews: (Array.isArray(viewers) ? viewers : [])
      .filter((viewer) => !hidden.has(viewer?.id) && !hidden.has(viewer?.userId))
  };
}
