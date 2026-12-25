/**
 * A small card over whatever is on the page: a player from the leaderboard, a
 * general from your profile. A tap anywhere round it, Back or Escape puts it
 * away.
 */

export function popup(label = "") {
  const doc = globalThis.document;
  if (!doc?.body) return null;
  const box = doc.createElement("div");
  box.className = "overlay pop";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  if (label) box.setAttribute("aria-label", label);
  const card = doc.createElement("div");
  card.className = "pop-card";
  card.tabIndex = -1;
  const body = doc.createElement("div");
  body.className = "pop-body";
  const back = doc.createElement("button");
  back.type = "button";
  back.className = "link-back";
  back.textContent = "Back";
  card.append(body, back);
  box.append(card);
  const before = doc.activeElement;
  const close = () => {
    box.remove();
    doc.removeEventListener("keydown", onKey);
    before?.focus?.({ preventScroll: true });
  };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  back.addEventListener("click", close);
  box.addEventListener("click", (e) => { if (e.target === box) close(); });
  doc.addEventListener("keydown", onKey);
  doc.body.append(box);
  card.focus({ preventScroll: true });
  return { body, close };
}

/** A few facts in two columns: what it is, and the figure. */
export function facts(pairs) {
  const doc = globalThis.document;
  const list = doc.createElement("dl");
  list.className = "player-facts";
  for (const [k, v] of pairs) {
    const dt = doc.createElement("dt");
    dt.textContent = k;
    const dd = doc.createElement("dd");
    dd.textContent = v;
    list.append(dt, dd);
  }
  return list;
}
