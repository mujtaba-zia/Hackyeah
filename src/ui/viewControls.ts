import type { Store } from "../app/store";
import type { HudActions } from "./actions";
import { controlsHelp, copy } from "./copy";
import { el } from "./dom";

const ZOOM_STEP = 1.3;

/** Zoom and fit buttons for people without a wheel, the switch between day and night, and a card that lists every way to move around. */
export function mountViewControls(root: HTMLElement, store: Store, actions: HudActions): void {
  const help = el("dl", { class: "help-card", attrs: { id: "view-help" } });
  help.hidden = true;
  for (const [keys, action] of controlsHelp) help.append(el("dt", { text: keys }), el("dd", { text: action }));

  const button = (glyph: string, label: string, onClick: () => void) =>
    el("button", { text: glyph, title: label, attrs: { type: "button", "aria-label": label }, on: { click: onClick } });
  const helpToggle = button("?", copy.help, () => {
    help.hidden = !help.hidden;
    helpToggle.setAttribute("aria-expanded", String(!help.hidden));
  });
  helpToggle.setAttribute("aria-expanded", "false");
  helpToggle.setAttribute("aria-controls", "view-help");

  // The button shows, and says, what pressing it brings: a moon by day, a sun by night.
  const nightToggle = button("", "", () => actions.setNight(!store.get().night));
  const showNight = (night: boolean): void => {
    const label = night ? copy.toDay : copy.toNight;
    nightToggle.textContent = night ? "☀" : "☾";
    nightToggle.title = label;
    nightToggle.setAttribute("aria-label", label);
  };
  showNight(store.get().night);
  store.subscribe((state, previous) => {
    if (state.night !== previous.night) showNight(state.night);
  });

  root.append(
    help,
    el(
      "div",
      { class: "view-buttons" },
      button("+", copy.zoomIn, () => actions.zoom(ZOOM_STEP)),
      button("−", copy.zoomOut, () => actions.zoom(1 / ZOOM_STEP)),
      button("⤢", copy.fit, () => actions.fitWorld()),
      nightToggle,
      helpToggle,
    ),
  );
}
