// Responsive presentation only. The saved arrangement is never changed just because a map needs more room.
export function mapPaneVisibility(ui, { isMap = false, focus = false, height = Infinity, dockOverride = null } = {}) {
  if (!isMap) return { showLib: ui.showLib, showTools: ui.showTools, showDock: ui.showDock };
  if (focus) return { showLib: false, showTools: false, showDock: false };
  return { showLib: ui.showLib, showTools: ui.showTools, showDock: dockOverride ?? (ui.showDock && height >= 620) };
}
